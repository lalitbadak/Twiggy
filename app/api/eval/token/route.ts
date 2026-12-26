import { createEvalToken } from "@/lib/auth/eval-token";
import { getDb } from "@/lib/db";

export const POST = (request: Request) => createEvalToken(getDb(), request);
