import { deleteCart, showCart } from "@/lib/api/commerce";
import { withRequestId } from "@/lib/api/respond";
import { getDb } from "@/lib/db";

export const GET = (request: Request) =>
  withRequestId(request, () => showCart(getDb(), request));
export const DELETE = (request: Request) =>
  withRequestId(request, () => deleteCart(getDb(), request));
