// Operational events go through @cuny-ai-lab/cail-log ONLY (scripts/check-logging.sh fails CI on
// any other console use in worker/src). The tenant field list is closed: nothing here can carry a
// question, source text, title, filename, URL, subject, token, provider body or exception text.
//   - route is the route TEMPLATE (":id" placeholders), never a concrete path;
//   - error_type is a stable code or a packed count slug such as "r2_c5_x0", never a message.
import { createCailLogger, defineEventCatalog, workersStructuredSink, type CailHttpMethod, type CailTerminalFields } from "@cuny-ai-lab/cail-log";
import type { Env } from "./env";
import { AppError } from "./errors";

const catalog = defineEventCatalog({
  // One per request that reached the router (route is the template) or failed before it.
  "slides.request.completed": { source: "tenant", severity: "outcome", required: ["request_id", "route", "http_method", "status", "duration_ms", "terminal"], optional: ["error_type", "req_bytes"] },
  // One per model call (the stream outlives its request event). error_type is "<task>_<code>", never content.
  "slides.model.completed": { source: "tenant", severity: "outcome", required: ["request_id", "duration_ms", "terminal"], optional: ["error_type"] },
  "slides.retention.sweep": { source: "tenant", severity: "info", required: ["error_type"], optional: ["duration_ms"] },
  "slides.retention.failed": { source: "tenant", severity: "error", required: ["error_type"], optional: [] },
});

function build(env: Env) {
  const configured = env.CAIL_LOG_ENV;
  const logEnv = configured === "production" || configured === "staging" || configured === "test" ? configured : "development";
  return createCailLogger({ service: "cail-slides", release: env.CF_VERSION_METADATA?.tag || "local", env: logEnv, sourceClass: "tenant", catalog, sink: workersStructuredSink });
}
const loggers = new WeakMap<object, ReturnType<typeof build>>();
export function logger(env: Env): ReturnType<typeof build> {
  let found = loggers.get(env);
  if (!found) {
    found = build(env);
    loggers.set(env, found);
  }
  return found;
}

const SLUG = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
/** A stable code for a thrown value. Never its message. */
export function errorType(error: unknown): string {
  if (error instanceof AppError) return SLUG.test(error.code) ? error.code : "app_error";
  const code = (error as { code?: unknown })?.code;
  if (typeof code === "string" && SLUG.test(code)) return code;
  const name = error instanceof Error && error.name ? error.name.toLowerCase().replace(/[^a-z0-9_.-]/g, "_").slice(0, 64) : "error";
  return SLUG.test(name) ? name : "error";
}

/** Terminal facts from a status and stable error code. */
export function terminalFor(status: number, code: string | null): CailTerminalFields {
  if (status < 400) return { outcome: "ok", reason: "completed" };
  if (code === "quota_exceeded") return { outcome: "denied", reason: "quota_blocked" };
  if (status === 499 || code === "request_cancelled") return { outcome: "cancelled", reason: "cancelled" };
  if (status === 504 || code === "request_timeout") return { outcome: "timeout", reason: "timeout" };
  if (status === 429) return { outcome: "denied", reason: "rate_limited" };
  if (status === 401 || status === 403) return { outcome: "denied", reason: "denied" };
  if (status < 500) return { outcome: "client_error", reason: "client_error" };
  if (code === "invalid_model_response" || code === "model_output_limit") return { outcome: "error", reason: "application_failure" };
  return { outcome: "error", reason: "upstream_failure" };
}

const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
/** The request method as the log schema's closed set. */
export function httpMethod(method: string): NonNullable<CailHttpMethod> {
  return (METHODS.has(method) ? method : "_OTHER") as NonNullable<CailHttpMethod>;
}

export interface RequestFacts {
  request_id: string;
  route: string;
  http_method: NonNullable<CailHttpMethod>;
  status: number;
  duration_ms: number;
  req_bytes?: number;
}

export function logRequest(env: Env, facts: RequestFacts, code: string | null): void {
  const terminal = terminalFor(facts.status, code);
  if (terminal.outcome === "ok") logger(env).emit("slides.request.completed", { ...facts, terminal });
  else logger(env).emit("slides.request.completed", { ...facts, terminal, ...(code ? { error_type: code } : {}) });
}

export function logModel(env: Env, requestId: string, task: string, durationMs: number, status: number, code: string | null): void {
  const terminal = terminalFor(status, code);
  const base = { request_id: requestId, duration_ms: durationMs };
  if (terminal.outcome === "ok") logger(env).emit("slides.model.completed", { ...base, terminal });
  else logger(env).emit("slides.model.completed", { ...base, terminal, error_type: `${task}_${code ?? "error"}`.slice(0, 64) });
}

/** A Hono route path as the log schema's template: ":id" becomes "{id}", "*" becomes "{path}". */
export function routeTemplate(path: string | undefined): string {
  if (!path || !path.startsWith("/")) return "/slides/{path}";
  const template = path.replace(/:([A-Za-z][A-Za-z0-9_]*)/gu, "{$1}").replace(/\*/gu, "{path}");
  return template.length <= 160 ? template : "/slides/{path}";
}
