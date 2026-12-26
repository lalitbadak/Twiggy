// The browser's calls to the REST API. The session cookie goes with each one by itself.

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** A full page load, so nothing from the last session stays in memory. */
export function fullLoad(path: string) {
  window.location.assign(path);
}

/** A signed-out answer sends the browser to the login page. */
export async function api<T>(
  path: string,
  { method = "GET", body }: { method?: string; body?: object } = {},
): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data as T;
  if (response.status === 401 && path !== "/api/auth/login") fullLoad("/login");
  const { error = "Something went wrong.", code = "INTERNAL", details } = data;
  throw new ApiError(error, response.status, code, details);
}

export const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : "Couldn't reach Twiggy. Check your connection.";
