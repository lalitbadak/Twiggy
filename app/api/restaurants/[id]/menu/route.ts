import { restaurantMenu } from "@/lib/api/commerce";
import { withRequestId } from "@/lib/api/respond";
import { getDb } from "@/lib/db";

export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  withRequestId(request, async () => restaurantMenu(getDb(), request, (await params).id));
