import { withRequestId } from "@/lib/api/respond";
import { login } from "@/lib/auth/service";
import { getDb } from "@/lib/db";

export const POST = (request: Request) => withRequestId(request, () => login(getDb(), request));
