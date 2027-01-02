// Gateway access over the GATEWAY service binding only (a same-zone global fetch() to the public
// URL reaches the zone origin and answers 404).
import { createCailClient, type CailClient, type CailCredential, type CailModelCatalogEntry } from "@cuny-ai-lab/cail-client";
import type { ModelChoice, ModelRequest, ModelTask, SessionInfo } from "../../shared/types";
import type { Env } from "./env";
import { AppError, errorShape } from "./errors";
import { logModel } from "./logging";
import { MAX_OUTPUT, SYSTEM } from "./prompts";

const GATEWAY_ORIGIN = "https://tools.ailab.gc.cuny.edu";
const CATALOG_CACHE_MS = 10 * 60 * 1000;

function binding(env: Env): Fetcher {
  if (!env.GATEWAY) throw new AppError("gateway_unavailable", "The model service is unreachable from this tool.", 503, true);
  return env.GATEWAY;
}

export function gatewayClient(env: Env): CailClient {
  return createCailClient({ app: "slides", fetchImpl: (input, init) => binding(env).fetch(input as RequestInfo, init) });
}

const caches = new WeakMap<object, { at: number; rows: Map<string, CailModelCatalogEntry> }>();
async function catalog(env: Env): Promise<Map<string, CailModelCatalogEntry>> {
  const key = binding(env);
  const held = caches.get(key);
  if (held && Date.now() - held.at < CATALOG_CACHE_MS) return held.rows;
  const snapshot = await gatewayClient(env).getCatalogSnapshot({ modality: "all", signal: AbortSignal.timeout(5000) });
  const rows = new Map(snapshot.data.map((row) => [row.id, row]));
  caches.set(key, { at: Date.now(), rows });
  return rows;
}

const price = (value: string | undefined): number => (Number(value) > 0 ? Number(value) : 0);

/** The models a person may pick: those in MODELS that the Gateway offers now, in that order. */
export async function modelChoices(env: Env): Promise<ModelChoice[]> {
  const rows = await catalog(env);
  return (env.MODELS ?? "deepseek-v4.1-flash-1214").split(",").flatMap((entry) => {
    const [id = "", note = "", inPrice, outPrice] = entry.split("|").map((part) => part.trim());
    const row = rows.get(id);
    if (!row || row.status !== "active") return [];
    return [{ id, name: row.name ?? id, note: note.replace(";", ","), images: row.capabilities.some((c) => /vision|image/u.test(c)), inPrice: price(inPrice), outPrice: price(outPrice) }];
  });
}

export async function session(env: Env, credential: CailCredential, signal: AbortSignal): Promise<SessionInfo> {
  const [models, quota] = await Promise.all([
    modelChoices(env),
    gatewayClient(env)
      .getQuota(credential, { signal })
      .catch(() => null),
  ]);
  return { models, quota: quota ? { limit: quota.limit / 1e6, remaining: Math.max(0, quota.estimated_remaining) / 1e6 } : null };
}

const TASKS = new Set<ModelTask>(["outline", "first", "slide", "edit", "fix", "deck", "redesign", "alt"]);

export function parseModelRequest(body: Record<string, unknown>): ModelRequest {
  const { task, model, input } = body;
  const bad = () => new AppError("invalid_request", "The request could not be read.", 400);
  if (typeof task !== "string" || !TASKS.has(task as ModelTask) || typeof model !== "string") throw bad();
  if (typeof input === "string") return { task: task as ModelTask, model, input };
  if (!Array.isArray(input) || !input.length || input.length > 24) throw bad();
  const parts = input.map((part: { type?: unknown; text?: unknown; image_url?: { url?: unknown } }) => {
    if (part?.type === "text" && typeof part.text === "string") return { type: "text" as const, text: part.text };
    const url = part?.image_url?.url;
    // Pictures come as data only: the model service must never be told to fetch an address.
    if (part?.type === "image_url" && typeof url === "string" && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/u.test(url)) return { type: "image_url" as const, image_url: { url } };
    throw bad();
  });
  return { task: task as ModelTask, model, input: parts };
}

/**
 * One model call as server-sent events: `beat` while the model thinks, `text` with each piece of the
 * answer, then `done` with the token counts, or `error`. Nothing is stored or logged but the outcome.
 */
export async function runModel(env: Env, request: ModelRequest, credential: CailCredential, signal: AbortSignal, requestId: string, waitUntil: (work: Promise<unknown>) => void): Promise<Response> {
  const choices = await modelChoices(env);
  const choice = choices.find((m) => m.id === request.model) ?? choices[0];
  if (!choice) throw new AppError("model_unavailable", "No model is available right now. Try again in a few minutes.", 503);
  const row = (await catalog(env)).get(choice.id);
  const started = Date.now();
  const input = typeof request.input === "string" || choice.images ? request.input : request.input.filter((part) => part.type === "text");
  const hex = () => crypto.randomUUID().replaceAll("-", "");
  const upstream = await gatewayClient(env).chatCompletions(
    {
      model: choice.id,
      messages: [{ role: "system", content: SYSTEM[request.task] }, { role: "user", content: input }],
      max_tokens: MAX_OUTPUT[request.task],
      stream: true,
      stream_options: { include_usage: true },
      ...(row?.capabilities.includes("reasoning") ? { reasoning_effort: "low" } : {}),
    } as never,
    credential,
    { signal, correlation: { request_id: requestId, trace_id: hex(), span_id: hex().slice(0, 16), trace_flags: 0 as const } },
  );
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const send = (event: string, data: unknown) => writer.write(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
  const work = (async () => {
    let finish: string | null = null;
    let usage: unknown = null;
    let any = false;
    let lastBeat = 0;
    try {
      const reader = (upstream.body as ReadableStream<Uint8Array>).getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
          const line = buffer.slice(0, at).trim();
          buffer = buffer.slice(at + 1);
          if (!line.startsWith("data:") || line.endsWith("[DONE]")) continue;
          const chunk = JSON.parse(line.slice(5)) as { error?: unknown; usage?: unknown; choices?: Array<{ finish_reason?: string | null; delta?: { content?: unknown } }> };
          if (chunk.error) throw new AppError("provider_stream_error", "The model stopped before it finished. Try again.", 502, true);
          if (chunk.usage) usage = chunk.usage;
          const first = chunk.choices?.[0];
          if (first?.finish_reason) finish = first.finish_reason;
          if (typeof first?.delta?.content === "string" && first.delta.content) {
            any = true;
            await send("text", first.delta.content);
          } else if (Date.now() - lastBeat > 5000) {
            lastBeat = Date.now();
            await send("beat", {});
          }
        }
      }
      if (finish === "length") throw new AppError("model_output_limit", "The model ran out of room before it finished. Try again, or ask for less at once.", 502, true);
      if (!any) throw new AppError("invalid_model_response", "The model returned an empty answer. Try again.", 502, true);
      const u = (usage ?? {}) as { prompt_tokens?: number; completion_tokens?: number };
      await send("done", { cost: ((u.prompt_tokens ?? 0) * choice.inPrice + (u.completion_tokens ?? 0) * choice.outPrice) / 1e6 });
      logModel(env, requestId, request.task, Date.now() - started, 200, null);
    } catch (error) {
      const shape = errorShape(error);
      logModel(env, requestId, request.task, Date.now() - started, shape.status, shape.code);
      await send("error", { code: shape.code, message: shape.message, retry: shape.retry }).catch(() => undefined);
    } finally {
      await writer.close().catch(() => undefined);
    }
  })();
  waitUntil(work);
  return new Response(readable, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "x-accel-buffering": "no" } });
}

export interface WebResult { url: string; title: string; text: string }

/** Web search through the Gateway. Only the search words leave the app. */
export async function webSearch(env: Env, query: string, credential: CailCredential, signal: AbortSignal): Promise<WebResult[]> {
  const token = typeof credential === "object" && "token" in credential ? credential.token : "";
  const response = await binding(env).fetch(`${GATEWAY_ORIGIN}/v1/search`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-cail-identity-jwt": token, "x-cail-app": "slides" },
    body: JSON.stringify({ query: query.slice(0, 200), count: 6 }),
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new AppError(response.status === 429 ? "search_rate_limited" : "search_unavailable", "Web search is not available right now.", response.status === 429 ? 429 : 502, true);
  }
  const data = (await response.json()) as unknown;
  const list = (Array.isArray(data) ? data : ((data as { results?: unknown })?.results ?? [])) as Array<Record<string, unknown>>;
  return list.slice(0, 8).flatMap((r) => {
    const url = String(r.link ?? r.url ?? "");
    const text = String(r.snippet ?? r.content ?? r.text ?? "");
    return /^https?:\/\//u.test(url) && text ? [{ url, title: String(r.title ?? url).slice(0, 200), text: text.slice(0, 6000) }] : [];
  });
}
