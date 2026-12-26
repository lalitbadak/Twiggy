import { withRequestId } from "@/lib/api/respond";
import { signup } from "@/lib/auth/service";
import { getDb } from "@/lib/db";

export const POST = (request: Request) =>
  withRequestId(request, () => signup(getDb(), request));
