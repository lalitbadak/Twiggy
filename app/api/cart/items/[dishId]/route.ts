import { deleteCartItem, updateCartItem } from "@/lib/api/commerce";
import { withRequestId } from "@/lib/api/respond";
import { getDb } from "@/lib/db";

type Context = { params: Promise<{ dishId: string }> };

export const PATCH = (request: Request, { params }: Context) =>
  withRequestId(request, async () => updateCartItem(getDb(), request, (await params).dishId));
export const DELETE = (request: Request, { params }: Context) =>
  withRequestId(request, async () => deleteCartItem(getDb(), request, (await params).dishId));
