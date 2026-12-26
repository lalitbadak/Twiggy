import { logout } from "@/lib/auth/service";
import { getDb } from "@/lib/db";

export const POST = (request: Request) => logout(getDb(), request);
