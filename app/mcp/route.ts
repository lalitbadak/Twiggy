import { withRequestId } from "@/lib/api/respond";
import { getDb } from "@/lib/db";
import { handleMcp } from "@/lib/mcp/http";

const handle = (request: Request) =>
  withRequestId(request, (requestId) => handleMcp(getDb(), request, requestId));

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
