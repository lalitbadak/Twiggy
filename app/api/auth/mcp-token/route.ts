import { createMcpToken, revokeMcpTokens } from "@/lib/auth/service";
import { getDb } from "@/lib/db";

export const POST = (request: Request) => createMcpToken(getDb(), request);
export const DELETE = (request: Request) => revokeMcpTokens(getDb(), request);
