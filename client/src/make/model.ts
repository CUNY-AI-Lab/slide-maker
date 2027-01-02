import type { ContentPart, ModelTask } from "../../../shared/types";
import { api, ApiError } from "../api";

export interface Answer { text: string; cost: number }
export const isQuota = (error: unknown) => error instanceof ApiError && error.code === "quota_exceeded";

/** One model call. `onText` sees the answer as it grows. A dropped or failed call is tried once more. */
export async function ask(task: ModelTask, model: string, input: string | ContentPart[], signal: AbortSignal, onText?: (text: string) => void): Promise<Answer> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await once(task, model, input, signal, onText);
    } catch (error) {
      if (signal.aborted || attempt || isQuota(error) || !(error instanceof ApiError) || !(error.retry || error.code === "network_error" || error.code === "interrupted")) throw error;
      await new Promise<void>((resolve) => {
        const resume = () => { clearTimeout(delay); signal.removeEventListener("abort", resume); resolve(); };
        const delay = setTimeout(resume, 1500);
        signal.addEventListener("abort", resume, { once: true });
      });
    }
  }
}

// The server sends something at least every ten seconds. Longer silence means the connection is dead.
const SILENCE_MS = 40_000;
const RESPONSE_MS = 120_000;
// Models think before they write, and that sends no text: 87 s was measured for one plain slide.
const THINKING_MS = 300_000;

async function once(task: ModelTask, model: string, input: string | ContentPart[], signal: AbortSignal, onText?: (text: string) => void): Promise<Answer> {
  const dropped = () => new ApiError({ code: "interrupted", message: "The connection dropped before the model finished. Try again." });
  const quiet = new AbortController();
  let timer = setTimeout(() => quiet.abort(), RESPONSE_MS);
  // The server still sends heartbeats when a model stops producing text.
  let progress: ReturnType<typeof setTimeout> | undefined;
  const stalled = () => quiet.abort(new ApiError({ code: "model_stalled", message: "The model stopped responding. Try again." }));
  try {
    const response = await api.raw("POST", "/model", { body: JSON.stringify({ task, model, input }), headers: { "content-type": "application/json" }, signal: AbortSignal.any([signal, quiet.signal]) });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    progress = setTimeout(stalled, THINKING_MS);
    const decoder = new TextDecoder();
    let buffer = "";
    let text = "";
    for (;;) {
      clearTimeout(timer);
      timer = setTimeout(() => quiet.abort(), SILENCE_MS);
      const { value, done } = await reader.read().catch(() => { throw dropped(); });
      if (done) throw dropped();
      buffer += decoder.decode(value, { stream: true });
      for (let at = buffer.indexOf("\n\n"); at >= 0; at = buffer.indexOf("\n\n")) {
        const block = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        const event = /^event: (.*)$/mu.exec(block)?.[1];
        const data = JSON.parse(/^data: (.*)$/mu.exec(block)?.[1] ?? "null") as unknown;
        if (event === "text" && typeof data === "string" && data.length) {
          clearTimeout(progress);
          progress = setTimeout(stalled, THINKING_MS);
          text += data;
          onText?.(text);
        } else if (event === "done") return { text, cost: (data as { cost?: number }).cost ?? 0 };
        else if (event === "error") {
          const e = data as { code: string; message: string; retry: boolean };
          throw new ApiError({ code: e.code, message: e.message, retry: e.retry, status: 502 });
        }
      }
    }
  } catch (error) {
    if (signal.aborted || !quiet.signal.aborted) throw error;
    throw quiet.signal.reason instanceof ApiError ? quiet.signal.reason : dropped();
  } finally {
    clearTimeout(timer);
    clearTimeout(progress);
  }
}
