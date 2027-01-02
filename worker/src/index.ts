// CAIL Slides Worker. Reached only through Doorway's SLIDES service binding at
// https://tools.ailab.gc.cuny.edu/slides/. Order of checks: canonical origin, readiness, the public
// paths (which ignore any identity), then both identity legs, the browser origin on writes, the route.
import { Hono } from "hono";
import type { Env } from "./env";
import { AppError, errorResponse, errorShape, requestIdFrom } from "./errors";
import { authenticate } from "./identity";
import { livePublic } from "./index-db";
import { errorType, httpMethod, logRequest, routeTemplate } from "./logging";
import { servePublicData } from "./publish";
import { readiness } from "./readiness";
import { sweep } from "./retention";
import { apiRoutes, type Vars } from "./routes";
import { APP_CSP, assertWriteOrigin, isCanonicalOrigin, MOUNT, PUBLIC, PUBLIC_CSP } from "./security";

export { DeckStore } from "./store/DeckStore";

/** Longest a request may run (one model call). */
const DEADLINE_MS = 8 * 60 * 1000;

async function asset(env: Env, path: string, headers: Record<string, string>): Promise<Response> {
  if (!env.ASSETS) throw new AppError("not_found", "Not found.", 404);
  const found = await env.ASSETS.fetch(new Request(new URL(path, "https://assets.local")));
  if (!found.ok) {
    await found.body?.cancel();
    throw new AppError("not_found", "Not found.", 404);
  }
  const response = new Response(found.body, { headers: { "content-type": found.headers.get("content-type") ?? "application/octet-stream" } });
  for (const [name, value] of Object.entries({ "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin", ...headers })) response.headers.set(name, value);
  return response;
}

async function publicRoute(path: string, env: Env, ctx: ExecutionContext): Promise<Response> {
  // Built files for the viewer, and the fonts. Their names change when they do.
  if (path.startsWith("/static/")) return asset(env, `/p${path}`, { "cache-control": "public, max-age=31536000, immutable", "access-control-allow-origin": "*" });
  const data = await servePublicData(env, path, (work) => ctx.waitUntil(work));
  if (data) return data;
  const page = /^\/([0-9a-f]{20})\/?$/u.exec(path);
  if (!page) throw new AppError("not_found", "Not found.", 404);
  const row = await livePublic(env, page[1] as string);
  const response = await asset(env, "/public", { "cache-control": "no-cache", "content-security-policy": PUBLIC_CSP, "x-robots-tag": row?.indexable ? "all" : "noindex" });
  return row ? response : new Response(response.body, { status: 404, headers: response.headers });
}

const verified = new WeakMap<Request, Vars>();
const app = new Hono<{ Bindings: Env; Variables: Vars }>();
app.use("*", async (c, next) => {
  const started = Date.now();
  const vars = verified.get(c.req.raw);
  if (!vars) throw new AppError("authentication_required", "Sign in with CUNY to continue.", 401);
  c.set("caller", vars.caller);
  c.set("requestId", vars.requestId);
  c.set("signal", vars.signal);
  await next();
  const code = c.res.status >= 400 ? c.res.headers.get("x-slides-error") : null;
  c.res.headers.delete("x-slides-error");
  c.res.headers.set("x-cail-request-id", vars.requestId);
  logRequest(c.env, { request_id: vars.requestId, route: routeTemplate(c.req.routePath), http_method: httpMethod(c.req.method), status: c.res.status, duration_ms: Date.now() - started }, code);
});
app.route(`${MOUNT}/api`, apiRoutes());
app.get(`${MOUNT}/*`, async (c) => {
  const path = new URL(c.req.url).pathname.slice(MOUNT.length);
  if (path.startsWith("/api/")) throw new AppError("not_found", "Not found.", 404);
  // Files have a dot in their last part; everything else is a page of the app.
  const file = /\.[a-z0-9]+$/iu.test(path);
  return asset(c.env, file ? path : "/", { "cache-control": file ? "private, max-age=31536000, immutable" : "no-store", "content-security-policy": APP_CSP });
});
app.all("*", () => {
  throw new AppError("not_found", "Not found.", 404);
});
app.onError((error, c) => {
  const response = errorResponse(error, c.get("requestId") ?? crypto.randomUUID());
  const shape = errorShape(error);
  response.headers.set("x-slides-error", !(error instanceof AppError) && shape.code === "service_unavailable" ? errorType(error) : shape.code);
  return response;
});

export async function handle(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  if (!isCanonicalOrigin(url)) return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
  const requestId = requestIdFrom(request.headers);
  const reading = request.method === "GET" || request.method === "HEAD";
  try {
    if (url.pathname === `${MOUNT}/health` && reading) return await readiness(env);
    if (url.pathname.startsWith(`${PUBLIC}/`)) {
      if (!reading) throw new AppError("not_found", "Not found.", 404);
      return await publicRoute(url.pathname.slice(PUBLIC.length), env, ctx);
    }
    const caller = await authenticate(request, env);
    assertWriteOrigin(request);
    if (url.pathname === MOUNT && reading) return new Response(null, { status: 308, headers: { location: `${url.origin}${MOUNT}/`, "cache-control": "no-store" } });
    if (!url.pathname.startsWith(`${MOUNT}/`)) throw new AppError("not_found", "Not found.", 404);
    verified.set(request, { caller, requestId, signal: AbortSignal.any([request.signal, AbortSignal.timeout(DEADLINE_MS)]) });
    return await app.fetch(request, env, ctx);
  } catch (error) {
    const response = errorResponse(error, requestId);
    logRequest(env, { request_id: requestId, route: url.pathname.startsWith(`${PUBLIC}/`) ? "/slides/p/{path}" : "/slides", http_method: httpMethod(request.method), status: response.status, duration_ms: 0 }, errorShape(error).code);
    return response;
  }
}

export default {
  fetch: handle,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(sweep(env));
  },
} satisfies ExportedHandler<Env>;
