import type { z } from "zod";
import type { RefusalCode } from "../commerce/types";

/** The `code` in every error body, across the whole API. */
export type ErrorCode =
  | RefusalCode
  | "UNAUTHORIZED"
  | "INVALID_CREDENTIALS"
  | "EMAIL_TAKEN"
  | "RATE_LIMITED"
  | "GENIE_UNAVAILABLE"
  | "CONFIRM_FIRST"
  | "INTERNAL";

/** Every API response is private, so none may be cached. */
const NO_STORE = { "Cache-Control": "no-store" };

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

export function empty(headers: Record<string, string> = {}) {
  return new Response(null, { status: 204, headers: { ...NO_STORE, ...headers } });
}

export function failure(
  status: number,
  code: ErrorCode,
  message: string,
  headers: Record<string, string> = {},
  details?: Record<string, unknown>,
) {
  return json({ error: message, code, ...(details && { details }) }, status, headers);
}

export function tooMany(retryAfterSeconds: number) {
  return failure(429, "RATE_LIMITED", "Too many requests. Try again later.", {
    "Retry-After": String(retryAfterSeconds),
  });
}

export function isJsonRequest(request: Request): boolean {
  return (request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json");
}

/** The parsed body, or undefined when it is missing or not JSON. */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

export function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
    .join("; ");
}
