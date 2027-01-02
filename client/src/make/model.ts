import type { ContentPart, ModelTask } from "../../../shared/types";
import { api, ApiError } from "../api";

export interface Answer { text: string; cost: number }
export const isQuota = (error: unknown) => error instanceof ApiError && error.code === "quota_exceeded";

/** One model call. `onText` sees the answer as it grows. A dropped or failed call is tried once more. */
export async function ask(task: ModelTask, model: string, input: string | ContentPart[], signal: AbortSignal, onText?: (text: string) => void): Promise<Answer> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await once(task, model, input, signal, onText);
    } catch (error) {
      if (signal.aborted || attempt || !(error instanceof ApiError) || !(error.retry || error.code === "network_error" || error.code === "interrupted")) throw error;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

async function once(task: ModelTask, model: string, input: string | ContentPart[], signal: AbortSignal, onText?: (text: string) => void): Promise<Answer> {
  const response = await api.raw("POST", "/model", { body: JSON.stringify({ task, model, input }), headers: { "content-type": "application/json" }, signal });
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  const dropped = () => new ApiError({ code: "interrupted", message: "The connection dropped before the model finished. Try again." });
  for (;;) {
    const { value, done } = await reader.read().catch((error: unknown) => {
      throw signal.aborted ? error : dropped();
    });
    if (done) throw dropped();
    buffer += decoder.decode(value, { stream: true });
    for (let at = buffer.indexOf("\n\n"); at >= 0; at = buffer.indexOf("\n\n")) {
      const block = buffer.slice(0, at);
      buffer = buffer.slice(at + 2);
      const event = /^event: (.*)$/mu.exec(block)?.[1];
      const data = JSON.parse(/^data: (.*)$/mu.exec(block)?.[1] ?? "null") as unknown;
      if (event === "text") {
        text += String(data);
        onText?.(text);
      } else if (event === "done") return { text, cost: (data as { cost?: number }).cost ?? 0 };
      else if (event === "error") {
        const e = data as { code: string; message: string; retry: boolean };
        throw new ApiError({ code: e.code, message: e.message, retry: e.retry, status: 502 });
      }
    }
  }
}
