// Who is looking at a page. Server components only.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { SESSION_COOKIE } from "../auth/request";
import { findUserByToken } from "../auth/tokens";
import { getDb } from "../db";

/** Read once per request, however many components ask. */
export const currentUser = cache(async () => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return (await findUserByToken(getDb(), token, "session"))?.user ?? null;
});

export async function requireUser() {
  const user = await currentUser();
  if (!user) redirect("/login");
  return user;
}

/** Ordering screens need the diet, allergens and city first. */
export async function requireProfile() {
  const user = await requireUser();
  if (!user.profileCompleted) redirect("/profile");
  return user;
}
