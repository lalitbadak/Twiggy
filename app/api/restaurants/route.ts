import { listRestaurants } from "@/lib/api/commerce";
import { withRequestId } from "@/lib/api/respond";
import { getDb } from "@/lib/db";

export const GET = (request: Request) =>
  withRequestId(request, () => listRestaurants(getDb(), request));
