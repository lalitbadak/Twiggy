import { failure, json } from "../auth/http";
import type { RefusalCode, Result } from "../commerce/types";

/**
 * 400 bad input, 403 not onboarded, 404 not there (or not yours), 409 conflicts with the
 * current state, 422 a rule says no. Typed against the codes, so a new one without a status
 * does not compile.
 */
export const STATUS: Record<RefusalCode, number> = {
  INVALID_INPUT: 400,
  PROFILE_INCOMPLETE: 403,
  NOT_FOUND: 404,
  NOT_IN_CART: 404,
  DIFFERENT_RESTAURANT: 409,
  EMPTY_CART: 409,
  CART_CHANGED: 409,
  DELIVERY_CHANGED: 409,
  PRICE_CHANGED: 409,
  CONFIRMATION_USED: 409,
  CONFIRMATION_EXPIRED: 409,
  TOO_LATE_TO_CANCEL: 409,
  ALREADY_CANCELLED: 409,
  OTHER_CITY: 422,
  RESTAURANT_CLOSED: 422,
  OUTSIDE_OPENING_HOURS: 422,
  DIET_CONFLICT: 422,
  ALLERGEN_CONFLICT: 422,
  UNCHECKED_ALLERGENS: 422,
  QUANTITY_LIMIT: 422,
  OVER_BUDGET: 422,
  LARGE_ORDER_NOT_CONFIRMED: 422,
};

/** An engine result as an HTTP response. */
export function send<T>(result: Result<T>, successStatus = 200): Response {
  if (result.ok) return json(result.data, successStatus);
  return failure(STATUS[result.code], result.code, result.message, {}, result.details);
}

/**
 * What went wrong, for the log. Database errors carry the query's values (emails, addresses,
 * token hashes) in their message, so only the underlying cause and the stack are kept.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return "A non-error value was thrown.";
  const reason =
    error.cause instanceof Error ? error.cause.message : error.message.split("\nparams:")[0];
  // The stack repeats the message, and a value in it could pass for a stack line.
  const frames = (error.stack ?? "")
    .replace(error.message, "")
    .split("\n")
    .filter((line) => line.startsWith("    at "))
    .slice(0, 8);
  return [`${error.name}: ${reason}`, ...frames].join("\n");
}

/** Gives the response an X-Request-Id, and logs anything unexpected under the same id. */
export async function withRequestId(
  request: Request,
  work: (requestId: string) => Promise<Response>,
): Promise<Response> {
  const requestId = crypto.randomUUID();
  let response: Response;
  try {
    response = await work(requestId);
  } catch (error) {
    const { pathname } = new URL(request.url);
    console.error(`[${requestId}] ${request.method} ${pathname} ${describeError(error)}`);
    response = failure(500, "INTERNAL", "Something went wrong.");
  }
  response.headers.set("X-Request-Id", requestId);
  return response;
}
