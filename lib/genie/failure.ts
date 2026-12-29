// What went wrong with a reply, in words for the user and counts for the host's logs.
import { APICallError, RetryError, wrapLanguageModel, type LanguageModel } from "ai";

export type Category = "rate_limit" | "timeout" | "provider" | "internal";

export const SORRY = "Genie could not finish that. Please try again.";
const LEAD = "Genie could not finish that.";
const BY_HAND = "You can still order from the Restaurants page and your cart.";

export const failureText: Record<Category, string> = {
  rate_limit: `${LEAD} The free model has no requests left for now. ${BY_HAND}`,
  timeout: `${LEAD} The model took too long to answer. Try again. ${BY_HAND}`,
  provider: `${LEAD} The model service failed. Try again in a moment. ${BY_HAND}`,
  internal: SORRY,
};

/** A failure from the model's side, sorted by what the user can do about it. */
export function classify(error: unknown): { category: Category; status?: number } {
  const cause = RetryError.isInstance(error) ? error.lastError : error;
  const { statusCode, code } = (cause ?? {}) as { statusCode?: unknown; code?: unknown };
  const status = [statusCode, code].find((value): value is number => typeof value === "number");
  const text =
    cause instanceof Error ? `${cause.name} ${cause.message}` : (JSON.stringify(cause) ?? "");
  // 402 is OpenRouter out of credit, which waiting and trying again doesn't mend either.
  if (status === 429 || status === 402 || /rate.?limit|quota|too many requests/i.test(text)) {
    return { category: "rate_limit", status };
  }
  if (status === 408 || status === 504 || /time(?:d )?.?out/i.test(text)) {
    return { category: "timeout", status };
  }
  return { category: "provider", status };
}

/**
 * The model with one more try for a passing failure. Never after a rate limit, since the free
 * quota is small and shared, and never once this reply has run a change.
 */
export function retryingOnce(model: LanguageModel, changed: () => boolean): LanguageModel {
  if (typeof model === "string" || model.specificationVersion !== "v4") return model;
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      wrapStream: async ({ doStream }) => {
        try {
          return await doStream();
        } catch (error) {
          const passing =
            APICallError.isInstance(error) && error.isRetryable && error.statusCode !== 429;
          if (!passing || changed()) throw error;
          return doStream();
        }
      },
    },
  });
}

export interface TurnLog {
  request_id: string;
  outcome: "ok" | "error" | "stopped" | "preview_only";
  category?: Category;
  status?: number;
  model?: string;
  steps: number;
  tool_calls: number;
  ms: number;
  input_tokens?: number;
  output_tokens?: number;
}

/** One line per reply. No message, dish, name, address or key goes in it. */
export function logTurn(turn: TurnLog) {
  const line = JSON.stringify({ event: "genie_turn", ...turn });
  if (turn.outcome === "error") console.error(line);
  else console.info(line);
}
