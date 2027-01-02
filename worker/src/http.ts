// Request helpers: bounded JSON bodies, response helpers, store-error mapping.
import { AppError } from "./errors";

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers } });
}

/** Reads a request body as text, refusing more than `limit` bytes (declared or streamed). */
export async function boundedText(request: Request, limit: number): Promise<string> {
  const declared = Number(request.headers.get("content-length"));
  if (declared > limit) throw new AppError("body_too_large", "This is too large to send. Try a smaller file or less text.", 413);
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new AppError("body_too_large", "This is too large to send. Try a smaller file or less text.", 413);
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

export type JsonObject = { [key: string]: unknown };

export async function readJson(request: Request, limit: number): Promise<JsonObject> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new AppError("invalid_request", "Send a JSON request.", 415);
  let data: unknown;
  try {
    data = JSON.parse(await boundedText(request, limit));
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("invalid_request", "The request could not be read.", 400);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new AppError("invalid_request", "The request could not be read.", 400);
  return data as JsonObject;
}

const STORE_ERRORS: Record<string, [number, string, string]> = {
  not_found: [404, "not_found", "Not found."],
  stale_revision: [409, "stale_revision", "This deck was changed in another tab or window. Reload to get the latest version."],
  too_many_slides: [409, "limit_reached", "A deck can hold 120 slides."],
  deck_too_large: [413, "deck_too_large", "This slide or deck is too large to save. Remove some content and try again."],
};

/** Runs a DeckStore call; the codes it throws become the app's errors. */
export async function viaStore<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const known = STORE_ERRORS[message];
    throw known ? new AppError(known[1], known[2], known[0]) : error;
  }
}

/** A trimmed single-line string of 1..max characters, or the fallback when absent. */
export function cleanTitle(value: unknown, max: number, fallback?: string): string {
  if (value === undefined || value === null || value === "") {
    if (fallback !== undefined) return fallback;
    throw new AppError("invalid_request", "Give it a title.", 400);
  }
  if (typeof value !== "string") throw new AppError("invalid_request", "A title must be text.", 400);
  const title = value.replace(/[\u0000-\u001f\u007f]+/gu, " ").replace(/\s+/gu, " ").trim();
  if (!title) {
    if (fallback !== undefined) return fallback;
    throw new AppError("invalid_request", "Give it a title.", 400);
  }
  return title.slice(0, max);
}
