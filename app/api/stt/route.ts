import { withRequestId } from "@/lib/api/respond";
import { getDb } from "@/lib/db";
import { handleStt } from "@/lib/voice/stt";

/** The service is waited for for 20 seconds, past the host's shortest default. */
export const maxDuration = 30;

export const POST = (request: Request) =>
  withRequestId(request, (requestId) => handleStt(getDb(), request, requestId));
