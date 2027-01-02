// Test harness: real CAIL identity (a test issuer signs both legs), real D1, R2 and Durable Objects
// from the Workers runtime, and a stand-in for the GATEWAY service binding only.
import { env as testEnv } from "cloudflare:workers";
import { createTestIdentityIssuer, TEST_SUBJECTS, type TestIdentityIssuer } from "@cuny-ai-lab/cail-identity/testing";
import { quotaSnapshotBody } from "@cuny-ai-lab/cail-client/testing";
import worker from "../worker/src/index";
import type { Env } from "../worker/src/env";
import { APP_AUDIENCE } from "../worker/src/identity";

export const ORIGIN = "https://tools.ailab.gc.cuny.edu";
export const ALICE = TEST_SUBJECTS.alice;
export const BOB = TEST_SUBJECTS.bob;
export const api = (path: string) => `/slides/api${path}`;

let issuerPromise: Promise<TestIdentityIssuer> | undefined;
export const issuer = () => (issuerPromise ??= createTestIdentityIssuer());

export interface FakeFetcher extends Fetcher {
  calls: Request[];
}
export function fakeFetcher(handler: (r: Request) => Response | Promise<Response>): FakeFetcher {
  const calls: Request[] = [];
  return {
    calls,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      calls.push(request.clone());
      return handler(request);
    },
  } as unknown as FakeFetcher;
}

const row = (id: string, name: string) => ({ id, object: "model", name, task: "Text Generation", recommended: true, tier: "recommended", order: 1, status: "active", modality: "text", provider: "workers-ai", upstream_model: id, pricing_known: "catalog", streaming: true, sunset: null, capabilities: ["text-generation", "vision", "reasoning"], context_length: 1048576, registry_url: null });
const CATALOG = { object: "list", data: [row("deepseek-v4.1-flash-1214", "DeepSeek V4.1 Flash"), row("kimi-k3", "Kimi K3")] };

export type ChatHandler = (body: any, call: number) => ChatReply | Promise<ChatReply>;
export interface ChatReply {
  content?: string;
  tool_calls?: Array<{ id: string; name: string; arguments: string }>;
  finish_reason?: string;
  /** For streamed calls: the content split into these chunks. */
  chunks?: string[];
  response?: Response;
}
export interface GatewayOptions {
  chat?: ChatHandler;
  catalog?: () => Response;
  quota?: () => Response;
}

function sse(chunks: string[], finish = "stop"): Response {
  const lines = chunks.map((text) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text }, finish_reason: null }] })}\n\n`);
  lines.push(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: finish }] })}\n\n`, "data: [DONE]\n\n");
  return new Response(lines.join(""), { headers: { "content-type": "text/event-stream" } });
}

export function gateway(opts: GatewayOptions = {}): FakeFetcher {
  let chatCount = 0;
  return fakeFetcher(async (request) => {
    const path = new URL(request.url).pathname;
    if (path === "/v1/catalog") return opts.catalog ? opts.catalog() : Response.json(CATALOG);
    if (path === "/v1/quota") return opts.quota ? opts.quota() : Response.json(quotaSnapshotBody());
    if (path === "/v1/search") return Response.json([{ link: "https://example.org/a", title: "A page", snippet: "Something it says." }, { link: "javascript:alert(1)", title: "Bad", snippet: "x" }]);
    if (path === "/v1/chat/completions") {
      const body = (await request.json()) as any;
      const reply = opts.chat ? await opts.chat(body, chatCount++) : { content: "ok" };
      if (reply.response) return reply.response;
      if (body.stream) return sse(reply.chunks ?? [reply.content ?? ""], reply.finish_reason ?? "stop");
      const message: Record<string, unknown> = { role: "assistant", content: reply.content ?? "" };
      if (reply.tool_calls?.length) message.tool_calls = reply.tool_calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.arguments } }));
      return Response.json({
        id: "chatcmpl-test",
        object: "chat.completion",
        model: body.model,
        choices: [{ index: 0, message, finish_reason: reply.finish_reason ?? (reply.tool_calls?.length ? "tool_calls" : "stop") }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      });
    }
    return new Response(`unexpected path ${path}`, { status: 500 });
  });
}

export const ASSETS = () =>
  fakeFetcher((r) => {
    const path = new URL(r.url).pathname;
    if (path === "/" || path === "/index.html") return new Response("<!doctype html><title>CAIL Slides</title>", { headers: { "content-type": "text/html" } });
    if (path === "/assets/app.js") return new Response("void 0", { headers: { "content-type": "text/javascript" } });
    return new Response("<!doctype html><title>CAIL Slides</title>", { headers: { "content-type": "text/html" } });
  });

export async function makeEnv(overrides: Partial<Env> = {}, gw: GatewayOptions = {}): Promise<Env> {
  const iss = await issuer();
  const env: Env = {
    ASSETS: ASSETS(),
    GATEWAY: gateway(gw),
    DB: testEnv.DB,
    FILES: testEnv.FILES,
    DECKS: testEnv.DECKS,
    CAIL_IDENTITY_JWKS: iss.jwksJson,
    CAIL_IDENTITY_ISSUER: iss.issuer,
    CAIL_LOG_ENV: "test",
    MODELS: "deepseek-v4.1-flash-1214|lowest cost|0.3|1.2,kimi-k3|faster; costs more|3.3|16.5",
    ...overrides,
  };
  return env;
}

export async function legs(subject: string = ALICE, gatewaySubject: string = subject): Promise<Record<string, string>> {
  const iss = await issuer();
  return {
    "x-cail-identity-jwt": await iss.mintIdentityJwt({ audience: APP_AUDIENCE, subject }),
    "x-cail-gateway-identity-jwt": await iss.mintIdentityJwt({ audience: "cail:gateway", subject: gatewaySubject }),
  };
}

export interface CallOptions {
  method?: string;
  body?: unknown;
  /** Subject to sign in as; null sends no identity. Default ALICE. */
  as?: string | null;
  headers?: Record<string, string>;
  /** Origin header on writes. Default: the canonical origin; null sends none. */
  origin?: string | null;
  env?: Env;
  signal?: AbortSignal;
}

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;

export async function call(path: string, opts: CallOptions = {}): Promise<Response> {
  const method = opts.method ?? "GET";
  const headers: Record<string, string> = { ...(opts.as === null ? {} : await legs(opts.as ?? ALICE)), ...opts.headers };
  const origin = opts.origin === undefined ? ORIGIN : opts.origin;
  if (origin !== null && method !== "GET" && method !== "HEAD") headers.origin = origin;
  let body: BodyInit | undefined;
  if (opts.body instanceof Uint8Array || opts.body instanceof ReadableStream) {
    body = opts.body as BodyInit;
  } else if (opts.body !== undefined) {
    headers["content-type"] ??= "application/json";
    body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
  }
  const request = new Request(path.startsWith("http") ? path : `${ORIGIN}${path}`, { method, headers, body, ...(opts.signal ? { signal: opts.signal } : {}) });
  return worker.fetch(request, opts.env ?? (await makeEnv()), ctx);
}

export async function json<T = any>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

/** Parses a text/event-stream body into events. */
export async function events(response: Response): Promise<Array<{ event: string; data: any }>> {
  const text = await response.text();
  return text
    .split("\n\n")
    .filter((block) => block.trim())
    .map((block) => {
      const event = /^event: (.*)$/mu.exec(block)?.[1] ?? "message";
      const data = /^data: (.*)$/mu.exec(block)?.[1] ?? "null";
      return { event, data: JSON.parse(data) };
    });
}

export const chatCalls = (env: Env) => (env.GATEWAY as FakeFetcher).calls.filter((r) => new URL(r.url).pathname === "/v1/chat/completions");
export async function chatBodies(env: Env): Promise<any[]> {
  return Promise.all(chatCalls(env).map((r) => r.clone().json()));
}
