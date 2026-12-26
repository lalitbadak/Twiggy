import { withRequestId } from "@/lib/api/respond";
import { createMcpToken, revokeMcpTokens } from "@/lib/auth/service";
import { getDb } from "@/lib/db";

export const POST = (request: Request) =>
  withRequestId(request, () => createMcpToken(getDb(), request));
export const DELETE = (request: Request) =>
  withRequestId(request, () => revokeMcpTokens(getDb(), request));
