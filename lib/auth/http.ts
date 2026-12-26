import type { z } from "zod";

/** Every auth response is private, so none may be cached. */
const NO_STORE = { "Cache-Control": "no-store" };

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

export function empty(headers: Record<string, string> = {}) {
  return new Response(null, { status: 204, headers: { ...NO_STORE, ...headers } });
}

export function failure(status: number, message: string, headers: Record<string, string> = {}) {
  return json({ error: message }, status, headers);
}

export function tooMany(retryAfterSeconds: number) {
  return failure(429, "Too many requests. Try again later.", {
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
