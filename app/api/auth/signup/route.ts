import { signup } from "@/lib/auth/service";
import { getDb } from "@/lib/db";

export const POST = (request: Request) => signup(getDb(), request);
