import { cancelOneOrder } from "@/lib/api/commerce";
import { withRequestId } from "@/lib/api/respond";
import { getDb } from "@/lib/db";

export const POST = (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  withRequestId(request, async () => cancelOneOrder(getDb(), request, (await params).id));
