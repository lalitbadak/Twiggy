import { createPreview, showConfirmation } from "@/lib/api/commerce";
import { withRequestId } from "@/lib/api/respond";
import { getDb } from "@/lib/db";

export const GET = (request: Request) =>
  withRequestId(request, () => showConfirmation(getDb(), request));

export const POST = (request: Request) =>
  withRequestId(request, () => createPreview(getDb(), request));
