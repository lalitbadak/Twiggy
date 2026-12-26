import { createCartItem } from "@/lib/api/commerce";
import { withRequestId } from "@/lib/api/respond";
import { getDb } from "@/lib/db";

export const POST = (request: Request) =>
  withRequestId(request, () => createCartItem(getDb(), request));
