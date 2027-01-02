import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, ApiError } from "../api";
import { ask } from "./model";

const sse = (...events: Array<[string, unknown]>) => events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("");
/** A response that sends `text`, then ends, breaks or falls silent. */
const answer = (text: string, then: "end" | "break" | "silence", signal?: AbortSignal) =>
  new Response(new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode(text));
      signal?.addEventListener("abort", () => c.error(signal.reason));
      if (then === "end") c.close();
      if (then === "break") setTimeout(() => c.error(new TypeError("network error")), 1);
    },
  }));
const good = sse(["beat", {}], ["text", "Hel"], ["text", "lo"], ["done", { cost: 0.01 }]);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it.each(["break", "end", "silence"] as const)("tries once more when the connection meets a %s", async (how) => {
  const raw = vi.spyOn(api, "raw").mockImplementationOnce(async (_m, _p, init) => answer(sse(["text", "Hal"]), how, init?.signal)).mockImplementationOnce(async () => answer(good, "end"));
  const result = ask("slide", "m", "x", new AbortController().signal);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await result).toEqual({ text: "Hello", cost: 0.01 });
  expect(raw).toHaveBeenCalledTimes(2);
});
it("does not retry when the person stops, or when the allowance is used up", async () => {
  const stop = new AbortController();
  const raw = vi.spyOn(api, "raw").mockImplementation(async (_m, _p, init) => answer("", "silence", init?.signal));
  const stopped = expect(ask("slide", "m", "x", stop.signal)).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(10);
  stop.abort();
  await vi.advanceTimersByTimeAsync(5000);
  await stopped;
  raw.mockRejectedValue(new ApiError({ code: "quota_exceeded", message: "Used up", status: 429 }));
  await expect(ask("slide", "m", "x", new AbortController().signal)).rejects.toThrow("Used up");
  expect(raw).toHaveBeenCalledTimes(2);
});
