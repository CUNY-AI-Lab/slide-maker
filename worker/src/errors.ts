import { CailError } from "@cuny-ai-lab/cail-client";

export const LAUNCH_PATH = "/launch/slides";

/** An error this app answers with on purpose: a stable code, a safe message, an HTTP status. */
export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
    readonly retry = false,
  ) {
    super(message);
    this.name = "AppError";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[47][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** A supplied request ID if it is a lowercase UUIDv4/v7, else a fresh one. */
export function requestIdFrom(headers: Headers): string {
  const supplied = headers.get("x-cail-request-id") ?? "";
  return UUID.test(supplied) ? supplied : crypto.randomUUID();
}

export interface ErrorShape {
  status: number;
  code: string;
  message: string;
  retry: boolean;
  retryAfter?: number;
}

const TIMEOUT_ADVICE = "Try again in a minute.";

/** Maps anything thrown to the CAIL error contract. Never copies exception text or provider bodies. */
export function errorShape(error: unknown): ErrorShape {
  if (error instanceof AppError) return { status: error.status, code: error.code, message: error.message, retry: error.retry };
  if (error instanceof CailError) {
    const status = error.status >= 400 ? error.status : 502;
    const message = error.code === "quota_exceeded"
      ? "You have used this month's allowance."
      : error.code === "upstream_timeout" ? `${error.message} ${TIMEOUT_ADVICE}` : error.message;
    const retryAfter = error.extras.retry_after_seconds;
    return {
      status,
      code: error.code,
      message,
      retry: error.code === "quota_exceeded" ? false : error.extras.should_retry === true,
      ...(Number.isInteger(retryAfter) && (retryAfter ?? 0) > 0 ? { retryAfter } : {}),
    };
  }
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError") return { status: 504, code: "request_timeout", message: `The model did not finish in time. ${TIMEOUT_ADVICE}`, retry: true };
  if (name === "AbortError") return { status: 499, code: "request_cancelled", message: "The request was cancelled.", retry: false };
  return { status: 502, code: "service_unavailable", message: "The service is temporarily unavailable.", retry: true };
}

export function errorBody(shape: ErrorShape, requestId: string) {
  return { error: { code: shape.code, message: shape.message, request_id: requestId, ...(shape.status === 401 ? { launch: LAUNCH_PATH } : {}) } };
}

export function errorResponse(error: unknown, requestId: string): Response {
  const shape = errorShape(error);
  const headers: Record<string, string> = {
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-cail-request-id": requestId,
    "x-should-retry": shape.retry ? "true" : "false",
  };
  if (shape.retryAfter) headers["retry-after"] = String(shape.retryAfter);
  return Response.json(errorBody(shape, requestId), { status: shape.status, headers });
}
