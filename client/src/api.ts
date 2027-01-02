// Same-origin client for /slides/api. It never retries on its own. A lost CAIL session (a 401 whose
// body carries `launch`) sends the page through sign-in again with one top-level navigation, guarded
// by a sessionStorage timestamp so a sign-in loop cannot happen: within a minute of the last
// automatic restart the error is raised instead, carrying `signInUrl`, and the page shows a link.

export const BASE = "/slides";
export const API = `${BASE}/api`;
export const LAUNCH_PATH = "/launch/slides";
const LAUNCH = /^\/launch\/[a-z0-9-]+$/u;
export const RESTART_KEY = "cail-slides-signin-restart";
export const RESTART_WINDOW_MS = 60_000;

export interface ApiErrorInit {
  code: string;
  message: string;
  status?: number;
  retry?: boolean;
  requestId?: string | null;
  signInUrl?: string;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retry: boolean;
  readonly requestId: string | null;
  readonly signInUrl: string | undefined;
  constructor(init: ApiErrorInit) {
    super(init.message);
    this.name = "ApiError";
    this.code = init.code;
    this.status = init.status ?? 0;
    this.retry = init.retry ?? false;
    this.requestId = init.requestId ?? null;
    this.signInUrl = init.signInUrl;
  }
}

/** A friendly message for anything thrown by an API call or by the page itself. */
export function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.code === "network_error" ? "The models can't be reached right now. You can still edit by hand. Try again in a few minutes." : error.message;
  if (error instanceof DOMException && error.name === "AbortError") return "Cancelled.";
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Try again.";
}

export function isAbort(error: unknown): boolean {
  return (error instanceof DOMException || error instanceof Error) && (error as Error).name === "AbortError";
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ApiOptions {
  fetchImpl?: typeof fetch;
  location?: Pick<Location, "assign" | "href">;
  storage?: StorageLike | null;
  now?: () => number;
  /** Told when sign-in is needed but an automatic restart would loop: the page shows a link. */
  onSignInRequired?: (url: string) => void;
}

export interface RequestOptions {
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

export type Api = ReturnType<typeof createApi>;

const never = <T>() => new Promise<T>(() => undefined);

function safeStorage(): StorageLike | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

export function createApi(options: ApiOptions = {}) {
  const fetchImpl = options.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const location = options.location ?? globalThis.location;
  const storage = options.storage === undefined ? safeStorage() : options.storage;
  const now = options.now ?? Date.now;
  let leaving = false;

  /** True when this page may navigate to sign-in now; records the attempt. */
  function mayRestart(): boolean {
    if (!storage) return false;
    try {
      const last = Number(storage.getItem(RESTART_KEY));
      if (last && now() - last < RESTART_WINDOW_MS) return false;
      const stamp = String(now());
      storage.setItem(RESTART_KEY, stamp);
      return storage.getItem(RESTART_KEY) === stamp;
    } catch {
      return false;
    }
  }

  async function fail(response: Response): Promise<never> {
    let envelope: { code?: unknown; message?: unknown; request_id?: unknown; launch?: unknown } | undefined;
    try {
      envelope = ((await response.json()) as { error?: typeof envelope })?.error;
    } catch {
      envelope = undefined;
    }
    const code = typeof envelope?.code === "string" ? envelope.code : "service_unavailable";
    const message = typeof envelope?.message === "string" && envelope.message ? envelope.message : "The CUNY AI Lab service is unavailable. Try again later.";
    const requestId = typeof envelope?.request_id === "string" ? envelope.request_id : null;
    if (response.status === 401 && typeof envelope?.launch === "string") {
      const path = LAUNCH.test(envelope.launch) ? envelope.launch : LAUNCH_PATH;
      // The page is leaving for sign-in: this call, and any other that finds the session lost
      // meanwhile, never settles, so nothing reports a failure on the way out.
      if (leaving) return never();
      if (mayRestart()) {
        leaving = true;
        location.assign(path);
        return never();
      }
      options.onSignInRequired?.(path);
      throw new ApiError({ code, status: 401, message: "Your CUNY sign-in has ended. Sign in again to continue.", requestId, signInUrl: path });
    }
    throw new ApiError({ code, status: response.status, message, retry: response.headers.get("x-should-retry") === "true", requestId });
  }

  /** Sends a request and returns the Response when it is OK; any error goes through `fail`. */
  async function raw(method: string, path: string, init: { body?: BodyInit | null; headers?: Record<string, string>; signal?: AbortSignal; keepalive?: boolean } = {}): Promise<Response> {
    let response: Response;
    try {
      response = await fetchImpl(`${API}${path}`, {
        method,
        credentials: "same-origin",
        headers: { "x-cail-request-id": crypto.randomUUID(), ...(init.headers ?? {}) },
        ...(init.body !== undefined ? { body: init.body } : {}),
        ...(init.signal ? { signal: init.signal } : {}),
        ...(init.keepalive ? { keepalive: true } : {}),
      });
    } catch (error) {
      if (init.signal?.aborted || isAbort(error)) throw error;
      throw new ApiError({ code: "network_error", message: "The CUNY AI Lab service could not be reached. Check your connection and try again." });
    }
    if (!response.ok) return fail(response);
    return response;
  }

  async function json<T>(method: string, path: string, body?: unknown, opts: RequestOptions = {}): Promise<T> {
    const response = await raw(method, path, {
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(opts.headers ?? {}) },
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
    if (response.status === 204) return undefined as T;
    try {
      return (await response.json()) as T;
    } catch {
      throw new ApiError({ code: "unreadable_response", status: response.status, message: "The service sent an answer this page could not read. Try again." });
    }
  }

  /** Handles an error envelope that arrived inside a stream (an SSE `error` event). */
  function failWith(status: number, error: unknown): Promise<never> {
    return fail(new Response(JSON.stringify({ error }), { status, headers: { "content-type": "application/json" } }));
  }

  return {
    raw,
    failWith,
    get: <T>(path: string, opts?: RequestOptions) => json<T>("GET", path, undefined, opts),
    post: <T>(path: string, body: unknown = {}, opts?: RequestOptions) => json<T>("POST", path, body, opts),
    patch: <T>(path: string, body: unknown, opts?: RequestOptions) => json<T>("PATCH", path, body, opts),
    del: (path: string, opts?: RequestOptions) => json<void>("DELETE", path, undefined, opts),
  };
}

type SignInListener = (url: string) => void;
const signInListeners = new Set<SignInListener>();

/** The page's API client. Components subscribe to learn when to show a "Sign in again" link. */
export const api = createApi({ onSignInRequired: (url) => signInListeners.forEach((listener) => listener(url)) });

export function onSignInRequired(listener: SignInListener): () => void {
  signInListeners.add(listener);
  return () => signInListeners.delete(listener);
}
