// When the web app may still offer the Confirm button (DEF-12, DEF-19), on real engine data.
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addItem, getCart, setOrderAllergens, setQuantity } from "@/lib/commerce/cart";
import { confirmationStatus, placeOrder, previewOrder } from "@/lib/commerce/orders";
import type { CommerceContext } from "@/lib/commerce/types";
import type { Db } from "@/lib/db";
import { restaurants, users } from "@/lib/db/schema";
import { cartProblem, previewState } from "@/lib/web/format";
import {
  codeOf,
  contextFor,
  createCatalogDb,
  createUser,
  MINUTE,
  NOW,
  TIMEOUT,
  unwrap,
} from "./helpers/commerce";

let db: Db;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, close } = await createCatalogDb());
}, TIMEOUT);

afterAll(async () => {
  await close?.();
});

const DOSA = "D0001";

async function previewed() {
  const ctx = contextFor(db, await createUser(db));
  unwrap(await addItem(ctx, { dish_id: DOSA }));
  const preview = unwrap(await previewOrder(ctx));
  return { ctx, preview };
}

const stateOf = async (
  { ctx, preview }: Awaited<ReturnType<typeof previewed>>,
  after = 0,
) => previewState(preview, unwrap(await getCart(ctx)), NOW.getTime() + after);

const setProfile = (ctx: CommerceContext, values: Partial<typeof users.$inferInsert>) =>
  db.update(users).set(values).where(eq(users.id, ctx.user.id));

describe("cartProblem, the error on the menu and in the cart", () => {
  const versionOf = async (ctx: CommerceContext) => unwrap(await getCart(ctx)).version;

  it("stays while the cart is as it was, and goes with its next change", async () => {
    const ctx = contextFor(db, await createUser(db));
    unwrap(await addItem(ctx, { dish_id: DOSA }));
    // A dish from another restaurant is refused, which changes nothing.
    const refused = await addItem(ctx, { dish_id: "D0153" });
    expect(codeOf(refused)).toBe("DIFFERENT_RESTAURANT");

    const shown = cartProblem({ text: "Refused." }, await versionOf(ctx), false);
    expect(cartProblem(shown, await versionOf(ctx), false)).toBe(shown);
    unwrap(await setQuantity(ctx, { dish_id: DOSA, quantity: 2 }));
    expect(cartProblem(shown, await versionOf(ctx), false)).toBeUndefined();
  });

  it("takes the cart's version only once the action and its refresh are done", () => {
    const fresh = { text: "Refused." };
    expect(cartProblem(fresh, 1, true)).toBe(fresh);
    expect(cartProblem(fresh, undefined, false)).toBe(fresh);
    expect(cartProblem(fresh, 2, false)).toEqual({ text: "Refused.", version: 2 });
  });
});

describe("previewState", () => {
  it("is current while nothing has changed", async () => {
    expect(await stateOf(await previewed(), 10 * MINUTE - 1)).toBe("current");
  });

  it("expires after 10 minutes", async () => {
    expect(await stateOf(await previewed(), 10 * MINUTE)).toBe("expired");
  });

  it("is void once the cart version moves, even if the cart looks the same", async () => {
    const made = await previewed();
    unwrap(await setOrderAllergens(made.ctx, { add: ["peanut"], lift: [] }));
    expect(await stateOf(made)).toBe("changed");
  });

  it("waits for a cart at least as new as the preview", async () => {
    const { ctx, preview } = await previewed();
    const cart = unwrap(await getCart(ctx));
    const older = { ...cart, version: preview.cart_version - 1 };
    expect(previewState(preview, older, NOW.getTime())).toBe("loading");
  });

  it("is unavailable when the restaurant closes", async () => {
    const made = await previewed();
    const setOpen = (isOpen: boolean) =>
      db.update(restaurants).set({ isOpen }).where(eq(restaurants.id, "R001"));
    await setOpen(false);
    try {
      expect(await stateOf(made)).toBe("unavailable");
    } finally {
      await setOpen(true);
    }
  });

  it("is unavailable when the user has moved city", async () => {
    const made = await previewed();
    await setProfile(made.ctx, { city: "Mumbai" });
    expect(await stateOf(made)).toBe("unavailable");
  });

  it("is void when a profile change blocks a dish", async () => {
    const made = await previewed();
    await setProfile(made.ctx, { diet: "jain" });
    expect(await stateOf(made)).toBe("changed");
  });
});

describe("a preview that a later attempt voided", () => {
  const statusOf = async (ctx: CommerceContext, confirmation_id: string) =>
    unwrap(await confirmationStatus(ctx, { confirmation_id })).live;

  it("loses its Confirm button after a refused preview, though the cart is unchanged", async () => {
    const { ctx, preview } = await previewed();
    const id = preview.confirmation_id;
    expect(await statusOf(ctx, id)).toBe(true);
    expect(codeOf(await previewOrder(ctx, { budget: 100 }))).toBe("OVER_BUDGET");
    expect(await statusOf(ctx, id)).toBe(false);

    const cart = unwrap(await getCart(ctx));
    expect(previewState(preview, cart, NOW.getTime())).toBe("current"); // the cart can't tell
    expect(previewState(preview, cart, NOW.getTime(), id)).toBe("replaced");
    expect(codeOf(await placeOrder(ctx, { confirmation_id: id }))).toBe("CONFIRMATION_EXPIRED");
  });

  it("keeps the newest preview's button when an older one is the dead one", async () => {
    const { ctx, preview } = await previewed();
    const newer = unwrap(await previewOrder(ctx));
    const cart = unwrap(await getCart(ctx));
    expect(previewState(newer, cart, NOW.getTime(), preview.confirmation_id)).toBe("current");
  });

  it("calls used, expired, unknown and other people's confirmations dead", async () => {
    const { ctx, preview } = await previewed();
    const id = preview.confirmation_id;
    const other = contextFor(db, await createUser(db));
    expect(await statusOf(other, id)).toBe(false);
    expect(await statusOf(ctx, "cnf_missing")).toBe(false);
    expect(await statusOf({ ...ctx, now: new Date(preview.expires_at) }, id)).toBe(false);
    expect(await statusOf(ctx, id)).toBe(true);
    unwrap(await placeOrder(ctx, { confirmation_id: id }));
    expect(await statusOf(ctx, id)).toBe(false);
  });
});
