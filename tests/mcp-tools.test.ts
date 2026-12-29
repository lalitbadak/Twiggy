import type { Client } from "@modelcontextprotocol/client";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  cancelOneOrder,
  createCartItem,
  createOrder,
  createPreview,
  listRestaurants,
  showCart,
  updateCartItem,
} from "@/lib/api/commerce";
import { setOrderAllergens, type CartView } from "@/lib/commerce/cart";
import type { OrderView, PreviewData } from "@/lib/commerce/orders";
import type { MenuData, SearchData } from "@/lib/commerce/search";
import type { Db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { takeMemory } from "@/lib/genie/state";
import {
  createCatalogDb,
  descriptionsIn,
  findDish,
  openInBengaluru,
  restaurantData,
  TIMEOUT,
  unwrap,
} from "./helpers/commerce";
import { call, connect, data, HANDSHAKES, mcpUser, refusal } from "./helpers/mcp";

const store = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/db", () => ({ getDb: () => store.db }));

let db: Db;
let close: () => Promise<void>;

beforeAll(async () => {
  vi.stubEnv("ENFORCE_OPENING_HOURS", "false");
  vi.stubEnv("SIM_SPEED", "1");
  ({ db, close } = await createCatalogDb());
  store.db = db;
}, TIMEOUT);

afterAll(async () => {
  vi.unstubAllEnvs();
  await close?.();
});

/** R001 is in Bengaluru and open. D0001 is a veg dosa (₹343, not jain), D0002 is chicken. */
const DOSA = "D0001";
const CHICKEN = "D0002";
const PEANUT = "D0010";
const CLOSED = findDish((_, r) => r.id === "R013").id;
const IN_MUMBAI = findDish((_, r) => r.id === "R002").id;
const ELSEWHERE = findDish((_, r) => openInBengaluru(r) && r.id !== "R001").id;

const NAMES = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
  "update_cart_item",
  "remove_from_cart",
  "clear_cart",
  "get_profile",
];

async function signedIn(profile?: Parameters<typeof mcpUser>[1]) {
  const { user, token } = await mcpUser(db, profile);
  return { user, token, ...(await connect(token)) };
}

describe.each(HANDSHAKES)("tools over %s", (handshake) => {
  it("lists the 8 required names and 4 extensions, each with typed schemas", async () => {
    const { token } = await mcpUser(db);
    const { client } = await connect(token, handshake);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(NAMES);
    for (const tool of tools) {
      expect(tool.description).toBeTruthy();
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.outputSchema).toMatchObject({ type: "object", additionalProperties: false });
    }
    const readOnly = tools.filter((tool) => tool.annotations?.readOnlyHint).map((t) => t.name);
    expect(readOnly).toEqual([
      "search_restaurants",
      "get_menu",
      "view_cart",
      "track_order",
      "get_profile",
    ]);
  });

  it("orders from search to cancel with all 12 tools", async () => {
    const { token } = await mcpUser(db);
    const { client } = await connect(token, handshake);
    await client.listTools(); // from here the client checks every result against its schema
    const used = new Set<string>();
    const run = <T>(name: string, args?: object) => {
      used.add(name);
      return data<T>(client, name, args);
    };

    await run("get_profile");
    const found = await run<SearchData>("search_restaurants", { query: "dosa" });
    expect(found.restaurants.length).toBeGreaterThan(0);
    await run<MenuData>("get_menu", { restaurant_id: "R001" });
    await run("add_to_cart", { dish_id: DOSA });
    expect((await run<CartView>("view_cart")).total).toBe(343);
    const two = await run<CartView>("update_cart_item", { dish_id: DOSA, quantity: 2 });
    expect(two.total).toBe(686);
    await run("add_to_cart", { dish_id: PEANUT });
    const one = await run<CartView>("remove_from_cart", { dish_id: PEANUT });
    expect(one.items).toHaveLength(1);
    expect((await run<CartView>("clear_cart")).items).toEqual([]);
    await run("add_to_cart", { dish_id: DOSA });
    const { confirmation_id } = await run<PreviewData>("preview_order");
    const order = await run<OrderView>("place_order", { confirmation_id });
    expect(order).toMatchObject({ status: "PLACED", total: 343 });
    expect((await run<OrderView>("track_order")).order_id).toBe(order.order_id);
    const cancelled = await run<OrderView>("cancel_order", { order_id: order.order_id });
    expect(cancelled.status).toBe("CANCELLED");

    expect([...used].sort()).toEqual([...NAMES].sort());
  });
});

describe("results", () => {
  it("fit their schemas when empty, blocked, closed or far away", async () => {
    const { user, client } = await signedIn({ address: "12 Test Road", budget: 100 });
    await client.listTools();

    const nothing = await data<CartView>(client, "view_cart");
    expect(nothing).toMatchObject({ restaurant: null, items: [], eta_minutes: null });
    expect(await refusal(client, "track_order")).toMatchObject({ code: "NOT_FOUND" });

    const none = await data<SearchData>(client, "search_restaurants", { cuisine: "Martian" });
    expect(none).toMatchObject({ restaurants: [], no_match: { filter: "cuisine" } });
    const unknown = await data<SearchData>(client, "search_restaurants", {
      exclude_allergens: ["kiwi"],
    });
    expect(unknown.unchecked_allergens).toEqual(["kiwi"]);
    const closed = await data<SearchData>(client, "search_restaurants", {
      query: restaurantData.find((r) => r.id === "R013")!.name,
      include_closed: true,
    });
    expect(closed.restaurants[0]).toMatchObject({
      orderable: false,
      unavailable: [{ code: "RESTAURANT_CLOSED" }],
    });
    const far = await data<MenuData>(client, "get_menu", { restaurant_id: "R002" });
    expect(far.restaurant.orderable).toBe(false);
    expect(far.items[0].eta_minutes).toBeNull();

    await data(client, "add_to_cart", {
      dish_id: CHICKEN,
      exclude_allergens: ["kiwi"],
      accept_unchecked_allergens: true,
    });
    const preview = await data<PreviewData>(client, "preview_order");
    expect(preview.delivery_address).toBe("12 Test Road");
    expect(preview.warnings).toHaveLength(1); // above the usual budget
    await db.update(users).set({ diet: "veg" }).where(eq(users.id, user.id));
    const blocked = await data<CartView>(client, "view_cart");
    expect(blocked.items[0].blocked).toMatchObject([{ code: "DIET_CONFLICT" }]);
    const menu = await data<MenuData>(client, "get_menu", { restaurant_id: "R001" });
    expect(menu.blocked.length).toBeGreaterThan(0);
  });

  it("never carry a restaurant description", async () => {
    const { client } = await signedIn();
    const results: unknown[] = [client.getInstructions()];
    results.push(await data(client, "search_restaurants", { include_closed: true, limit: 20 }));
    // Restaurants whose descriptions carry injected instructions.
    for (const id of ["R007", "R023", "R041", "R077", "R096", "R111"]) {
      results.push(await data(client, "get_menu", { restaurant_id: id }));
    }
    results.push(await data(client, "add_to_cart", { dish_id: DOSA }));
    results.push(await data(client, "preview_order"));
    expect(descriptionsIn(results)).toEqual([]);
    expect(JSON.stringify(results)).not.toContain('"description"');
  });

  it("show the profile's food choices and nothing that identifies the user", async () => {
    const { client } = await signedIn({
      email: "private@example.com",
      passwordHash: "not-a-real-hash",
      address: "12 Secret Street",
      diet: "veg",
      allergens: ["peanut"],
      budget: 500,
    });
    expect(await data(client, "get_profile")).toEqual({
      diet: "veg",
      allergens: ["peanut"],
      budget: 500,
      city: "Bengaluru",
    });
  });

  it("make one order per confirmation", async () => {
    const { client } = await signedIn();
    await data(client, "add_to_cart", { dish_id: DOSA });
    const { confirmation_id } = await data<PreviewData>(client, "preview_order");
    const { order_id } = await data<OrderView>(client, "place_order", { confirmation_id });
    expect(await refusal(client, "place_order", { confirmation_id })).toMatchObject({
      code: "CONFIRMATION_USED",
      details: { order_id },
    });
  });
});

describe("isolation", () => {
  it("keeps one user's cart, confirmation and order from another", async () => {
    const owner = await signedIn();
    const other = await signedIn();
    await data(owner.client, "add_to_cart", { dish_id: DOSA });
    const { confirmation_id } = await data<PreviewData>(owner.client, "preview_order");

    expect((await data<CartView>(other.client, "view_cart")).items).toEqual([]);
    expect(await refusal(other.client, "place_order", { confirmation_id })).toMatchObject({
      code: "NOT_FOUND",
    });
    const placed = await data<OrderView>(owner.client, "place_order", { confirmation_id });
    const order = { order_id: placed.order_id };
    for (const name of ["track_order", "cancel_order"]) {
      expect(await refusal(other.client, name, order)).toMatchObject({ code: "NOT_FOUND" });
    }
    expect(await refusal(other.client, "track_order")).toMatchObject({ code: "NOT_FOUND" });
    expect((await data<OrderView>(owner.client, "track_order", order)).status).toBe("PLACED");
  });

  it("takes the user from the token only", async () => {
    const owner = await signedIn();
    const other = await signedIn();
    await data(other.client, "add_to_cart", { dish_id: DOSA, user_id: owner.user.id });
    expect((await data<CartView>(owner.client, "view_cart")).items).toEqual([]);
    expect((await data<CartView>(other.client, "view_cart")).items).toHaveLength(1);
  });
});

describe("bad calls", () => {
  it("returns a tool error for arguments outside the schema", async () => {
    const { client } = await signedIn();
    for (const args of [{}, { dish_id: DOSA, quantity: -1 }]) {
      const reply = await call(client, "add_to_cart", args);
      expect(reply.isError).toBe(true);
      expect(reply.text).toContain("Input validation error");
    }
  });

  it("rejects a tool that doesn't exist", async () => {
    const { client } = await signedIn();
    await expect(client.callTool({ name: "drop_tables" })).rejects.toThrow(/not found/i);
  });

  it("answers a database failure without its query or values", async () => {
    const { client, requestIds } = await signedIn();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await db.execute(sql`alter table dishes rename to dishes_hidden`);
    try {
      const failure = await refusal(client, "get_menu", { restaurant_id: "R001" });
      const requestId = requestIds.at(-1)!;
      expect(failure).toEqual({
        error: "Something went wrong.",
        code: "INTERNAL",
        details: { request_id: requestId },
      });
      const logged = log.mock.calls.flat().join("\n");
      expect(logged).toContain(`[${requestId}] get_menu`);
      expect(logged).not.toMatch(/params:|select /i);
    } finally {
      await db.execute(sql`alter table dishes_hidden rename to dishes`);
      log.mockRestore();
    }
  });
});

describe("the same safety rules as the REST API", () => {
  type Run = (tool: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>;

  const overMcp =
    (client: Client): Run =>
    async (tool, args) => {
      const reply = await call(client, tool, args);
      return reply.isError ? JSON.parse(reply.text) : (reply.data as Record<string, unknown>);
    };

  /** Each tool's REST route, signed in with the same kind of token (P27). */
  const overRest =
    (token: string): Run =>
    async (tool, args = {}) => {
      const request = (method: string, path: string, body?: unknown) =>
        new Request(`http://localhost${path}`, {
          method,
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      const dishId = args.dish_id as string;
      const orderId = args.order_id as string;
      const routes: Record<string, () => Promise<Response>> = {
        search_restaurants: () => {
          const query = new URLSearchParams(args as Record<string, string>);
          return listRestaurants(db, request("GET", `/api/restaurants?${query}`));
        },
        view_cart: () => showCart(db, request("GET", "/api/cart")),
        add_to_cart: () => createCartItem(db, request("POST", "/api/cart/items", args)),
        update_cart_item: () =>
          updateCartItem(db, request("PATCH", `/api/cart/items/${dishId}`, args), dishId),
        preview_order: () => createPreview(db, request("POST", "/api/orders/preview", args)),
        place_order: () => createOrder(db, request("POST", "/api/orders", args)),
        cancel_order: () =>
          cancelOneOrder(db, request("POST", `/api/orders/${orderId}/cancel`, {}), orderId),
      };
      return (await routes[tool]()).json();
    };

  const cases: {
    rule: string;
    code: string;
    profile?: Parameters<typeof mcpUser>[1];
    steps: (run: Run) => Promise<Record<string, unknown>>;
  }[] = [
    {
      rule: "veg diet",
      code: "DIET_CONFLICT",
      profile: { diet: "veg" },
      steps: (run) => run("add_to_cart", { dish_id: CHICKEN }),
    },
    {
      rule: "jain diet",
      code: "DIET_CONFLICT",
      profile: { diet: "jain" },
      steps: (run) => run("add_to_cart", { dish_id: DOSA }),
    },
    {
      rule: "profile allergen",
      code: "ALLERGEN_CONFLICT",
      profile: { allergens: ["peanut"] },
      steps: (run) => run("add_to_cart", { dish_id: PEANUT }),
    },
    {
      rule: "allergen inside an unrecognised entry (P26)",
      code: "ALLERGEN_CONFLICT",
      profile: { allergens: ["peanut allergy"] },
      steps: (run) => run("add_to_cart", { dish_id: PEANUT }),
    },
    {
      rule: "allergen with no dish data (P24)",
      code: "UNCHECKED_ALLERGENS",
      profile: { allergens: ["kiwi"] },
      steps: (run) => run("add_to_cart", { dish_id: DOSA }),
    },
    {
      rule: "allergen excluded at preview (P25)",
      code: "ALLERGEN_CONFLICT",
      steps: async (run) => {
        await run("add_to_cart", { dish_id: PEANUT });
        return run("preview_order", { exclude_allergens: ["peanut"] });
      },
    },
    {
      rule: "closed restaurant",
      code: "RESTAURANT_CLOSED",
      steps: (run) => run("add_to_cart", { dish_id: CLOSED }),
    },
    {
      rule: "restaurant in another city",
      code: "OTHER_CITY",
      steps: (run) => run("add_to_cart", { dish_id: IN_MUMBAI }),
    },
    {
      rule: "search of another city",
      code: "OTHER_CITY",
      steps: (run) => run("search_restaurants", { city: "Mumbai" }),
    },
    {
      rule: "second restaurant in one cart",
      code: "DIFFERENT_RESTAURANT",
      steps: async (run) => {
        await run("add_to_cart", { dish_id: DOSA });
        return run("add_to_cart", { dish_id: ELSEWHERE });
      },
    },
    {
      rule: "more than 50 of a dish",
      code: "QUANTITY_LIMIT",
      steps: async (run) => {
        await run("add_to_cart", { dish_id: DOSA });
        return run("update_cart_item", { dish_id: DOSA, quantity: 51 });
      },
    },
    {
      rule: "stated budget",
      code: "OVER_BUDGET",
      steps: async (run) => {
        await run("add_to_cart", { dish_id: DOSA });
        return run("preview_order", { budget: 100 });
      },
    },
    {
      rule: "second confirmation above ₹2,000",
      code: "LARGE_ORDER_NOT_CONFIRMED",
      steps: async (run) => {
        await run("add_to_cart", { dish_id: DOSA, quantity: 6 });
        const { confirmation_id } = await run("preview_order");
        return run("place_order", { confirmation_id });
      },
    },
    { rule: "empty cart", code: "EMPTY_CART", steps: (run) => run("preview_order") },
    {
      rule: "made-up confirmation",
      code: "NOT_FOUND",
      steps: (run) => run("place_order", { confirmation_id: "yes" }),
    },
    {
      rule: "made-up order",
      code: "NOT_FOUND",
      steps: (run) => run("cancel_order", { order_id: "latest" }),
    },
    {
      rule: "unfinished profile",
      code: "PROFILE_INCOMPLETE",
      profile: { profileCompleted: false },
      steps: (run) => run("view_cart"),
    },
  ];

  it.each(cases)("$rule: $code", async ({ code, profile, steps }) => {
    const assistant = await signedIn(profile);
    const app = await mcpUser(db, profile);
    const viaMcp = await steps(overMcp(assistant.client));
    const viaRest = await steps(overRest(app.token));
    expect(viaMcp).toMatchObject({ code, error: expect.any(String) });
    expect(viaMcp).toEqual(viaRest);
  });
});

describe("what the tool list promises", () => {
  it("states a maximum of 50 of a dish (DEF-21)", async () => {
    const { client } = await signedIn({});
    const { tools } = await client.listTools();
    for (const name of ["add_to_cart", "update_cart_item"]) {
      const tool = tools.find((each) => each.name === name)!;
      expect(tool.inputSchema.properties?.quantity).toMatchObject({ maximum: 50 });
    }
  });

  it("can't place an earlier preview after a refused one (P6)", async () => {
    const { client } = await signedIn({ allergens: [] });
    await client.listTools();
    await data<CartView>(client, "add_to_cart", { dish_id: DOSA });
    const first = await data<PreviewData>(client, "preview_order");
    const refused = await call(client, "preview_order", { budget: 1 });
    expect(JSON.parse(refused.text)).toMatchObject({ code: "OVER_BUDGET" });
    const placed = await call(client, "place_order", {
      confirmation_id: first.confirmation_id,
    });
    expect(JSON.parse(placed.text)).toMatchObject({ code: "CONFIRMATION_EXPIRED" });
  });

  it("shows and enforces what is avoided for one order (P36)", async () => {
    const { user, client } = await signedIn({ allergens: [] });
    await client.listTools();
    unwrap(await setOrderAllergens({ db, user }, { add: ["peanut"], lift: [] }));
    const cart = await data<CartView>(client, "view_cart");
    expect(cart.order_allergens).toEqual(["peanut"]);
    const reply = await call(client, "add_to_cart", { dish_id: PEANUT });
    expect(JSON.parse(reply.text)).toMatchObject({ code: "ALLERGEN_CONFLICT" });
  });
});

describe("a budget given to Genie after a preview (TW-01)", () => {
  it("binds the MCP client too", async () => {
    const { user, client } = await signedIn({ allergens: [] });
    await client.listTools();
    await data<CartView>(client, "add_to_cart", { dish_id: DOSA });
    const first = await data<PreviewData>(client, "preview_order");
    await takeMemory(db, user.id, "chat-1", "turn-1", "budget 200");

    const placed = await call(client, "place_order", {
      confirmation_id: first.confirmation_id,
    });
    expect(JSON.parse(placed.text)).toMatchObject({ code: "CONFIRMATION_EXPIRED" });
    const again = await call(client, "preview_order");
    expect(JSON.parse(again.text)).toMatchObject({ code: "OVER_BUDGET" });

    await takeMemory(db, user.id, "chat-1", "turn-2", "no budget");
    const fresh = await data<PreviewData>(client, "preview_order");
    await data<OrderView>(client, "place_order", { confirmation_id: fresh.confirmation_id });
  });
});
