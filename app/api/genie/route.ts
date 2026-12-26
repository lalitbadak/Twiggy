import { withRequestId } from "@/lib/api/respond";
import { getDb } from "@/lib/db";
import { handleGenie } from "@/lib/genie/http";

/** Above the model timeout, so a slow reply ends with a message and not a cut connection. */
export const maxDuration = 60;

export const POST = (request: Request) =>
  withRequestId(request, (requestId) => handleGenie(getDb(), request, requestId));
