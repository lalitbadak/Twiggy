import { login } from "@/lib/auth/service";
import { getDb } from "@/lib/db";

export const POST = (request: Request) => login(getDb(), request);
