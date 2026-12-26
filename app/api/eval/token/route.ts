import { withRequestId } from "@/lib/api/respond";
import { createEvalToken } from "@/lib/auth/eval-token";
import { getDb } from "@/lib/db";

export const POST = (request: Request) =>
  withRequestId(request, () => createEvalToken(getDb(), request));
