import { getProfile, updateProfile } from "@/lib/auth/service";
import { getDb } from "@/lib/db";

export const GET = (request: Request) => getProfile(getDb(), request);
export const PUT = (request: Request) => updateProfile(getDb(), request);
