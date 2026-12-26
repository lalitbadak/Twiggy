// Runs one tool. The MCP server and Genie both go through here, so a model sees the same
// results, refusals and errors from either.
import { describeError } from "../api/respond";
import type { ErrorCode } from "../auth/http";
import type { CommerceContext } from "../commerce/types";
import type { Tool } from "./definitions";

/** A failed call, in the same shape as a REST API error (OS7). */
export interface ToolError {
  error: string;
  code: ErrorCode;
  details?: Record<string, unknown>;
}

export type ToolOutcome =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; failure: ToolError };

export const internalError = (requestId: string): ToolError => ({
  error: "Something went wrong.",
  code: "INTERNAL",
  details: { request_id: requestId },
});

/** Never throws: a thrown message would reach the model, and database errors carry values. */
export async function runTool(
  tool: Tool,
  ctx: CommerceContext,
  input: object,
  requestId: string,
): Promise<ToolOutcome> {
  try {
    const result = await tool.run(ctx, input);
    if (!result.ok) {
      const { message, code, details } = result;
      return { ok: false, failure: { error: message, code, ...(details && { details }) } };
    }
    // The output schema is strict, so a field it doesn't list (a description) stops here (P5).
    return { ok: true, data: tool.output.parse(result.data) as Record<string, unknown> };
  } catch (error) {
    console.error(`[${requestId}] ${tool.name} ${describeError(error)}`);
    return { ok: false, failure: internalError(requestId) };
  }
}
