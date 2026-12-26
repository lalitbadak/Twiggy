import { withRequestId } from "@/lib/api/respond";
import { getProfile, updateProfile } from "@/lib/auth/service";
import { getDb } from "@/lib/db";

export const GET = (request: Request) =>
  withRequestId(request, () => getProfile(getDb(), request));
export const PUT = (request: Request) =>
  withRequestId(request, () => updateProfile(getDb(), request));
