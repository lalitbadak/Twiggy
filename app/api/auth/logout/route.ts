import { withRequestId } from "@/lib/api/respond";
import { logout } from "@/lib/auth/service";
import { getDb } from "@/lib/db";

export const POST = (request: Request) =>
  withRequestId(request, () => logout(getDb(), request));
