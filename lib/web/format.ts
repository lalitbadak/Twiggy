// Words and numbers as the web app shows them. No server code is imported here.
import type { CartView } from "../commerce/cart";
import type { PreviewData } from "../commerce/orders";
import type { Diet } from "../commerce/types";

export const DIET_LABELS: Record<Diet, string> = {
  veg: "Veg",
  jain: "Jain",
  eggetarian: "Eggetarian",
  nonveg: "Non-veg",
};

export const allergenLabel = (allergen: string) => allergen.replace(/_/g, " ");

export const rupees = (amount: number) => `₹${amount.toLocaleString("en-IN")}`;

const PROMISE = "Nothing is ordered until you confirm";

export interface StripProfile {
  diet: Diet | null;
  allergens: string[];
  city: string | null;
  profileCompleted: boolean;
}

/** The one line on every screen (P33). */
export function safetyText(profile: StripProfile | null): string {
  if (!profile) return PROMISE;
  const { diet, allergens, city, profileCompleted } = profile;
  if (!profileCompleted || !diet || !city) return `Profile incomplete · ${PROMISE}`;
  const avoiding = allergens.length
    ? `Avoiding ${allergens.map(allergenLabel).join(", ")}`
    : "No allergens listed";
  return [DIET_LABELS[diet], avoiding, city, PROMISE].join(" · ");
}

/** Whether a preview still describes the cart. The server checks again when it is placed. */
export function previewMatches(preview: PreviewData, cart: CartView): boolean {
  return (
    cart.total === preview.total &&
    cart.items.length === preview.items.length &&
    preview.items.every((item) =>
      cart.items.some(
        (line) => line.dish_id === item.dish_id && line.quantity === item.quantity,
      ),
    )
  );
}
