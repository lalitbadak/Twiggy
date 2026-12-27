import { withRequestId } from "@/lib/api/respond";
import { getDb } from "@/lib/db";
import { handleTts } from "@/lib/voice/tts";

export const POST = (request: Request) =>
  withRequestId(request, (requestId) => handleTts(getDb(), request, requestId));
