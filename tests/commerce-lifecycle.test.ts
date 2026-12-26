import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addItem } from "@/lib/commerce/cart";
import { DELIVERY_POINTS, travelMinutes } from "@/lib/commerce/delivery";
import { cancelOrder, placeOrder, previewOrder, trackOrder } from "@/lib/commerce/orders";
import type { CommerceContext } from "@/lib/commerce/types";
import type { Db } from "@/lib/db";
import {
  after,
  codeOf,
  contextFor,
  createCatalogDb,
  createUser,
  findDish,
  MINUTE,
  NOW,
  restaurantData,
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
const prep = findDish((d) => d.id === DOSA).prep_minutes;
const travel = travelMinutes(
  restaurantData.find((r) => r.id === "R001")!,
  DELIVERY_POINTS.Bengaluru,
);

const shopper = async () => contextFor(db, await createUser(db));
const at = (ctx: CommerceContext, now: Date): CommerceContext => ({ ...ctx, now });

async function order(ctx: CommerceContext) {
  unwrap(await addItem(ctx, { dish_id: DOSA }));
  const { confirmation_id } = unwrap(await previewOrder(ctx));
  return unwrap(await placeOrder(ctx, { confirmation_id }));
}

const track = async (ctx: CommerceContext, orderId?: string) =>
  unwrap(await trackOrder(ctx, { order_id: orderId }));

describe("simulator", () => {
  it("lands delivery on the ETA", async () => {
    const data = await order(await shopper());
    expect(data).toMatchObject({
      eta_minutes: prep + travel,
      minutes_remaining: prep + travel,
      placed_at: NOW.toISOString(),
      accepted_at: after(MINUTE).toISOString(),
      preparing_at: after(2 * MINUTE).toISOString(),
      out_for_delivery_at: after(prep * MINUTE).toISOString(),
      delivered_at: after((prep + travel) * MINUTE).toISOString(),
    });
  });

  it("moves through each stage at its exact time", async () => {
    const ctx = await shopper();
    const { order_id } = await order(ctx);
    const stages = [
      [MINUTE, "PLACED", "ACCEPTED"],
      [2 * MINUTE, "ACCEPTED", "PREPARING"],
      [prep * MINUTE, "PREPARING", "OUT_FOR_DELIVERY"],
      [(prep + travel) * MINUTE, "OUT_FOR_DELIVERY", "DELIVERED"],
    ] as const;
    for (const [offset, before, then] of stages) {
      expect((await track(at(ctx, after(offset - 1)), order_id)).status).toBe(before);
      expect((await track(at(ctx, after(offset)), order_id)).status).toBe(then);
    }
    const done = await track(at(ctx, after((prep + travel + 5) * MINUTE)), order_id);
    expect(done).toMatchObject({ minutes_remaining: 0, can_cancel: false });
  });

  it("can run faster for demos without changing the quoted ETA", async () => {
    const ctx = await shopper();
    const fast = { ...ctx, settings: { enforceOpeningHours: false, simSpeed: 60 } };
    const data = await order(fast);
    expect(data.eta_minutes).toBe(prep + travel);
    expect(data.accepted_at).toBe(after(1_000).toISOString());
    expect(data.delivered_at).toBe(after((prep + travel) * 1_000).toISOString());
  });
});

describe("cancelOrder", () => {
  it.each([
    ["PLACED", 0],
    ["ACCEPTED", MINUTE],
    ["PREPARING", 2 * MINUTE],
    ["PREPARING", prep * MINUTE - 1],
  ])("cancels while %s", async (status, offset) => {
    const ctx = await shopper();
    const { order_id } = await order(ctx);
    const later = at(ctx, after(offset));
    expect((await track(later, order_id)).status).toBe(status);

    const cancelled = unwrap(await cancelOrder(later, { order_id }));
    expect(cancelled).toMatchObject({
      status: "CANCELLED",
      cancelled_at: after(offset).toISOString(),
      can_cancel: false,
    });
  });

  it.each([
    ["the moment it leaves", prep * MINUTE, "OUT_FOR_DELIVERY"],
    ["after delivery", (prep + travel) * MINUTE, "DELIVERED"],
  ])("refuses %s", async (_, offset, status) => {
    const ctx = await shopper();
    const { order_id } = await order(ctx);
    const later = at(ctx, after(offset));
    expect(await cancelOrder(later, { order_id })).toMatchObject({
      code: "TOO_LATE_TO_CANCEL",
      details: { status },
    });
    expect((await track(later, order_id)).status).toBe(status);
  });

  it("cancels once, and the order stays cancelled", async () => {
    const ctx = await shopper();
    const { order_id } = await order(ctx);
    unwrap(await cancelOrder(ctx, { order_id }));
    expect(codeOf(await cancelOrder(ctx, { order_id }))).toBe("ALREADY_CANCELLED");
    const muchLater = at(ctx, after(24 * 60 * MINUTE));
    expect((await track(muchLater, order_id)).status).toBe("CANCELLED");
  });
});

describe("trackOrder", () => {
  it("returns the latest order when no id is given", async () => {
    const ctx = await shopper();
    expect(codeOf(await trackOrder(ctx))).toBe("NOT_FOUND");
    const first = await order(ctx);
    const second = await order(at(ctx, after(MINUTE)));

    expect((await track(at(ctx, after(2 * MINUTE)))).order_id).toBe(second.order_id);
    expect((await track(ctx, first.order_id)).order_id).toBe(first.order_id);
  });

  it("keeps orders private to their owner", async () => {
    const owner = await shopper();
    const other = await shopper();
    const { order_id } = await order(owner);

    for (const id of [order_id, crypto.randomUUID(), "not-an-id"]) {
      expect(codeOf(await trackOrder(other, { order_id: id }))).toBe("NOT_FOUND");
      expect(codeOf(await cancelOrder(other, { order_id: id }))).toBe("NOT_FOUND");
    }
    expect(codeOf(await trackOrder(other))).toBe("NOT_FOUND");
    expect((await track(owner, order_id)).status).toBe("PLACED");
  });
});
