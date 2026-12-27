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

/** An error about the cart, and the version of the cart it was about. */
export interface CartProblem {
  text: string;
  version?: number;
}

/**
 * The problem as it now stands. Its version is read once the refresh after the action is in.
 * A later change to the cart, made here, in the chat or anywhere else, takes the message with it.
 */
export function cartProblem(
  problem: CartProblem | undefined,
  version: number | undefined,
  busy: boolean,
): CartProblem | undefined {
  if (!problem || busy || version === undefined) return problem;
  if (problem.version === undefined) return { ...problem, version };
  return problem.version === version ? problem : undefined;
}

export type PreviewState =
  | "current"
  | "loading"
  | "expired"
  | "changed"
  | "replaced"
  | "unavailable";

/**
 * Whether a preview can still be confirmed, so the button is only offered when it can. The
 * server checks all of it again when the order is placed.
 */
export function previewState(
  preview: PreviewData,
  cart: CartView,
  now: number,
  /** A confirmation the server said is dead. The cart alone can't show that. */
  dead?: string,
): PreviewState {
  if (Date.parse(preview.expires_at) <= now) return "expired";
  // The cart on screen is older than the preview until the next fetch.
  if (cart.version < preview.cart_version) return "loading";
  if (cart.version > preview.cart_version) return "changed";
  if (preview.confirmation_id === dead) return "replaced";
  if (cart.restaurant && !cart.restaurant.orderable) return "unavailable";
  const same =
    cart.restaurant?.restaurant_id === preview.restaurant.restaurant_id &&
    cart.total === preview.total &&
    cart.items.length === preview.items.length &&
    preview.items.every((item) =>
      cart.items.some(
        (line) => line.dish_id === item.dish_id && line.quantity === item.quantity,
      ),
    );
  // A profile change can block a dish without changing the cart.
  return same && cart.items.every((line) => line.blocked.length === 0) ? "current" : "changed";
}
