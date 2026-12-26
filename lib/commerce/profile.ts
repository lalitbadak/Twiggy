import type { City } from "./cities";
import { loadProfile } from "./safety";
import { ok, type CommerceContext, type Diet, type Result } from "./types";

/** What an assistant may know about the user. No name, email, address or coordinates. */
export interface ProfileData {
  diet: Diet;
  allergens: string[];
  /** The default budget in whole rupees, or null if none is set. */
  budget: number | null;
  city: City;
}

export async function getProfile(ctx: CommerceContext): Promise<Result<ProfileData>> {
  const loaded = await loadProfile(ctx.db, ctx.user.id);
  if (!loaded.ok) return loaded;
  const { diet, allergens, budget, city } = loaded.data;
  return ok({ diet, allergens, budget, city });
}
