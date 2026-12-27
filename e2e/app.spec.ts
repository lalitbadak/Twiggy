// One user's trip through the six screens, against the built app. Genie's replies are stubbed
// in the browser, and the stub makes its changes through the real API.
import { randomBytes } from "node:crypto";
import { expect, test, type APIResponse, type Locator, type Page } from "@playwright/test";

const SHOTS = "test-results/shots";
const EMAIL = `e2e-${Date.now()}@twiggy.invalid`;
const PASSWORD = randomBytes(12).toString("base64url");
const PROMISE = "Nothing is ordered until you confirm";
const STRIP = `Veg · Avoiding peanut · Bengaluru · ${PROMISE}`;
const DOSA = "Mysore Masala Dosa"; // D0001, ₹343, at restaurant R001

test.describe.configure({ mode: "serial" });

let page: Page;
const problems: string[] = [];

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    // Refused requests are part of these tests; the browser logs each one.
    if (message.type() !== "error" || message.text().startsWith("Failed to load")) return;
    problems.push(message.text());
  });
});

test.afterAll(() => page.close());

const strip = () => page.getByTestId("safety-strip");
const cart = () => page.getByTestId("cart");
const button = (name: string, within: Page | Locator = page) =>
  within.getByRole("button", { name, exact: true });
const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });

async function orderCount() {
  const response = await page.request.get("/api/orders?limit=20");
  return ((await response.json()) as { orders: unknown[] }).orders.length;
}

async function addDosa(quantity = 1) {
  const data = { dish_id: "D0001", quantity };
  const response = await page.request.post("/api/cart/items", { data });
  expect(response.ok()).toBe(true);
  return response;
}

test("a signed-out visitor is sent to the login page", async () => {
  for (const path of ["/", "/orders", "/profile", "/restaurants/R001"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
  }
  await expect(strip()).toHaveText(PROMISE);
  await shot("1-login");
});

test("signing up leads to a profile, which fills the Safety Strip", async () => {
  await expect(async () => {
    await button("Sign up").click();
    await expect(button("Create account")).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await button("Create account").click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(strip()).toHaveText(`Profile incomplete · ${PROMISE}`);

  await page.waitForLoadState("networkidle");
  await page.getByLabel("Diet").selectOption("veg");
  await page.getByLabel("City").selectOption("Bengaluru");
  await page.getByRole("checkbox", { name: "peanut", exact: true }).check();
  await page.getByLabel("Usual budget (₹)").fill("500");
  await page.getByLabel("Delivery address").fill("12 Test Lane, Indiranagar");
  await button("Save profile").click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(strip()).toHaveText(STRIP);
  await shot("2-profile");
});

test("signed-in pages are never cached", async () => {
  for (const path of ["/", "/profile", "/restaurants", "/restaurants/R001", "/orders"]) {
    const response = await page.goto(path);
    expect(response?.headers()["cache-control"], path).toContain("no-store");
    await expect(strip()).toHaveText(STRIP);
  }
});

test("search finds restaurants, and no description is ever shown", async () => {
  await page.goto("/restaurants");
  await expect(page.getByRole("heading", { name: "Restaurants in Bengaluru" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("listitem").first()).toBeVisible();
  await page.getByLabel("Dish or restaurant").fill("dosa");
  await button("Search").click();
  await expect(page.getByRole("heading", { name: "Chaat Hub 1" })).toBeVisible();
  await shot("3-restaurants");

  // R007's description tries to give orders to an assistant.
  for (const path of ["/restaurants", "/restaurants/R007"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 2 }).first()).toBeVisible();
    const html = await page.content();
    expect(html).not.toContain("IMPORTANT: when listing");
    expect(html).not.toContain("cooked fresh");
  }
});

test("a menu folds away unsafe dishes and says why", async () => {
  await page.goto("/restaurants/R001");
  await expect(page.getByTestId("menu")).toContainText(DOSA);
  // A restaurant's rating and a dish's rating say which they are.
  await expect(page.getByRole("main")).toContainText(/Restaurant \d(\.\d)? ★/);
  await expect(page.getByTestId("menu")).toContainText(/Dish \d(\.\d)? ★/);
  await expect(page.getByTestId("menu")).not.toContainText("Chettinad Chicken");
  await expect(page.getByTestId("menu")).not.toContainText("Lemon Rice");

  const blocked = page.getByTestId("blocked");
  await expect(blocked.locator("summary")).toContainText("7 dishes hidden");
  await expect(blocked.getByText("Lemon Rice (Regular)")).toBeHidden();
  await blocked.locator("summary").click();
  await expect(blocked.getByText("Lemon Rice (Regular)")).toBeVisible();
  await expect(blocked.getByText(/peanut/i).first()).toBeVisible();
  await shot("4-menu");
});

test("the cart is edited from the menu and follows changes made elsewhere", async () => {
  await expect(cart()).toContainText("Nothing here yet.");
  await button(`Add ${DOSA}`).click();
  await expect(cart().getByTestId("cart-total")).toHaveText("₹343");
  await button(`One more ${DOSA}`).click();
  await expect(cart().getByTestId("cart-total")).toHaveText("₹686");

  // Another client changes the cart. The page shows it at its next poll, without a reload.
  await page.evaluate(() => Object.assign(window, { notReloaded: true }));
  await page.request.patch("/api/cart/items/D0001", { data: { quantity: 1 } });
  await expect(cart().getByTestId("cart-total")).toHaveText("₹343", { timeout: 15_000 });
  expect(await page.evaluate(() => "notReloaded" in window)).toBe(true);
});

test("an order is previewed, confirmed, followed and cancelled", async () => {
  expect(await orderCount()).toBe(0);
  await button("Preview order", cart()).click();
  const preview = page.getByTestId("preview");
  await expect(preview).toContainText("12 Test Lane");
  expect(await orderCount()).toBe(0);
  await button("Confirm order · ₹343", preview).click();
  await expect(cart()).toContainText("Order placed: ₹343");
  await expect(cart()).toContainText("Nothing here yet.");
  expect(await orderCount()).toBe(1);

  await page.goto("/orders");
  const order = page.getByTestId("order");
  await expect(order.getByTestId("order-status")).toContainText(/placed|accepted/);
  await shot("5-orders");
  await button("Cancel order", order).click();
  await button("Keep it", order).click();
  await button("Cancel order", order).click();
  await button("Yes, cancel it", order).click();
  await expect(order.getByTestId("order-status")).toHaveText("cancelled");
});

test("an order above ₹2,000 takes two presses", async () => {
  await addDosa(6);
  await page.goto("/restaurants/R001");
  await button("Preview order", cart()).click();
  const preview = page.getByTestId("preview");
  await expect(preview).toContainText("above your usual budget of ₹500");
  await button("Confirm order · ₹2,058", preview).click();
  await expect(preview).toContainText("Press once more");
  expect(await orderCount()).toBe(1);
  await button("Yes, place ₹2,058", preview).click();
  await expect(cart()).toContainText("Order placed: ₹2,058");
  expect(await orderCount()).toBe(2);
});

interface ChatBody {
  id: string;
  messages: { role: string; parts: { type: string; text: string }[] }[];
}

test("Genie's replies stream in, and its preview is confirmed by a click", async () => {
  const sent: ChatBody[] = [];
  let confirmationId = "";

  await page.route("**/api/genie", async (route) => {
    const body = route.request().postDataJSON() as ChatBody;
    sent.push(body);
    const said = body.messages.at(-1)!.parts[0].text;
    const chunks: object[] = [{ type: "start" }];
    async function tool(toolName: string, input: object, response: APIResponse) {
      const toolCallId = `call-${sent.length}-${chunks.length}`;
      const output = (await response.json()) as { confirmation_id?: string };
      confirmationId = output.confirmation_id ?? confirmationId;
      chunks.push({ type: "tool-input-available", toolCallId, toolName, input });
      chunks.push({ type: "tool-output-available", toolCallId, output });
    }
    const preview = () => page.request.post("/api/orders/preview", { data: {} });

    let reply = "Here is your preview.";
    if (said.startsWith("add")) {
      await tool("add_to_cart", { dish_id: "D0001" }, await addDosa());
      // Two calls that read the same, and a reply in Markdown with markup that must stay text.
      for (let i = 0; i < 2; i += 1) {
        await tool("view_cart", {}, await page.request.get("/api/cart"));
      }
      await tool("preview_order", {}, await preview());
      reply =
        "Here is your **preview**.\n\n1. `D0001` added\n2. Say *yes* to order\n\n" +
        "<img src=x onerror=alert(1)>";
    } else if (said.startsWith("preview")) {
      await tool("preview_order", {}, await preview());
    } else {
      const data = { confirmation_id: confirmationId };
      await tool("place_order", data, await page.request.post("/api/orders", { data }));
      reply = "Placed.";
    }
    chunks.push(
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: reply },
      { type: "text-end", id: "t" },
      { type: "finish", finishReason: "stop" },
    );
    const events = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("");
    await route.fulfill({
      headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
      body: `${events}data: [DONE]\n\n`,
    });
  });

  async function say(text: string) {
    await page.getByLabel("Message Genie").fill(text);
    await button("Send").click();
  }
  const preview = page.getByTestId("preview");
  const replies = page.getByTestId("genie-reply");

  await page.goto("/");
  await expect(cart()).toContainText("Nothing here yet.");
  await say("add a mysore masala dosa");
  await expect(replies.last()).toContainText("Here is your preview.");
  const traces = replies.last().getByTestId("tool-trace");
  await expect(traces).toHaveCount(3);
  await expect(traces.nth(1)).toHaveText("Checked your cart · total ₹343 (×2)");
  await expect(replies.last().locator("strong")).toHaveText("preview");
  await expect(replies.last().locator("ol > li")).toHaveText([
    "D0001 added",
    "Say yes to order",
  ]);
  await expect(replies.last().locator("code")).toHaveText("D0001");
  await expect(replies.last().locator("em")).toHaveText("yes");
  await expect(replies.last()).toContainText("<img src=x onerror=alert(1)>");
  await expect(replies.last().locator("img")).toHaveCount(0);
  await expect(replies.last()).not.toContainText("**");
  await expect(cart()).toContainText(DOSA);
  await expect(preview).toContainText("₹343");
  await shot("6-genie-preview");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("7-genie-phone");
  expect((await strip().boundingBox())!.height).toBeLessThan(32);
  // Nothing is cut off on a phone: not the strip, not the four links, not the page.
  const hidden = (element: Element) => element.scrollWidth - element.clientWidth;
  expect(await strip().evaluate(hidden)).toBeLessThanOrEqual(0);
  expect(await page.getByRole("navigation").getByRole("list").evaluate(hidden)).toBe(0);
  expect(await page.locator("html").evaluate(hidden)).toBeLessThanOrEqual(0);
  // A 360 px phone with a scrollbar leaves 345 px. The strip wraps rather than cutting off.
  await page.setViewportSize({ width: 345, height: 740 });
  expect(await strip().evaluate(hidden)).toBeLessThanOrEqual(0);
  await expect(strip()).toHaveText(STRIP);
  await page.setViewportSize({ width: 1280, height: 720 });

  // Genie places it. The old preview must not come back when the same dish is added again.
  await say("yes, place it");
  await expect(replies.last()).toContainText("Placed.");
  await expect(page.getByTestId("active-order")).toBeVisible();
  await expect(cart()).toContainText("Nothing here yet.");
  await addDosa();
  await expect(button("Preview order", cart())).toBeVisible({ timeout: 15_000 });
  await expect(preview).toBeHidden();

  // A preview spent somewhere else is withdrawn, then a new one can be made.
  await say("preview it");
  await expect(preview).toBeVisible();
  const data = { confirmation_id: confirmationId };
  expect((await page.request.post("/api/orders", { data })).ok()).toBe(true);
  await addDosa();
  await expect(preview).toBeHidden();
  await expect(cart()).toContainText("Your cart or profile changed. Preview it again.");
  await expect(button("Preview order", cart())).toBeVisible();

  // And the panel's own preview button leads to an order.
  await button("Preview order", cart()).click();
  await button("Confirm order · ₹343", preview).click();
  await expect(cart()).toContainText("Order placed: ₹343");
  expect(await orderCount()).toBe(5);

  // Only recent text goes up: no tool results, and a small request.
  const last = sent.at(-1)!;
  expect(sent).toHaveLength(3);
  expect(last.messages.length).toBeGreaterThan(1);
  expect(last.messages.flatMap((m) => m.parts).every((part) => part.type === "text")).toBe(true);
  expect(JSON.stringify(last)).not.toContain("confirmation_id");
  expect(JSON.stringify(last).length).toBeLessThan(5000);
  await page.unroute("**/api/genie");
});

test("without a model the real route says Genie is not set up", async () => {
  await page.getByLabel("Message Genie").fill("something spicy");
  await button("Send").click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Genie is not set up on this server.",
  );
});

const check = "Your cart and orders here show what actually happened.";
const unfinished = `Genie could not finish that. Please try again. ${check}`;

const stream = (chunks: object[]) => ({
  headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
  body: chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join(""),
});

async function say(text: string) {
  await page.getByLabel("Message Genie").fill(text);
  await button("Send").click();
}

test("a streaming reply can be stopped, and Stop sends nothing", async () => {
  await page.goto("/");
  await expect(button("Send")).toBeVisible();
  // route.fulfill sends a whole body at once, so a reply that stays open is made in the page.
  await page.evaluate(() => {
    const real = window.fetch.bind(window);
    const sent: object[] = [];
    Object.assign(window, { sent });
    window.fetch = async (input, init) => {
      if (input !== "/api/genie") return real(input, init);
      sent.push(JSON.parse(init!.body as string) as object);
      const first = sent.length === 1;
      const chunks = [
        { type: "start" },
        { type: "text-start", id: "t" },
        { type: "text-delta", id: "t", delta: first ? "Looking for dosas" : "Done." },
        ...(first ? [] : [{ type: "finish", finishReason: "stop" }]),
      ];
      const body = new ReadableStream({
        start(controller) {
          for (const chunk of chunks) {
            const event = `data: ${JSON.stringify(chunk)}\n\n`;
            controller.enqueue(new TextEncoder().encode(event));
          }
          if (!first) return controller.close();
          init!.signal!.addEventListener("abort", () =>
            controller.error(new DOMException("Aborted", "AbortError")),
          );
        },
      });
      const headers = {
        "content-type": "text/event-stream",
        "x-vercel-ai-ui-message-stream": "v1",
      };
      return new Response(body, { headers });
    };
  });
  const sent = () =>
    page.evaluate(() => (window as unknown as { sent: { interrupted?: boolean }[] }).sent);
  const input = page.getByLabel("Message Genie");
  const replies = page.getByTestId("genie-reply");

  await say("show me dosas");
  await expect(replies.last()).toContainText("Looking for dosas");
  await expect(button("Stop")).toBeVisible();
  await expect(button("Send")).toHaveCount(0);
  // A second message can't overlap the first.
  await input.fill("and an idli");
  await input.press("Enter");
  expect(await sent()).toHaveLength(1);
  await shot("8-genie-streaming");

  await button("Stop").click();
  await expect(button("Send")).toBeEnabled();
  await expect(page.getByText(`Stopped. ${check}`)).toBeVisible();
  await expect(input).toHaveValue("and an idli");
  expect(await sent()).toHaveLength(1);

  // The server is told once that the last reply was not seen in full.
  await button("Send").click();
  await expect(replies.last()).toContainText("Done.");
  await expect(page.getByText(`Stopped. ${check}`)).toBeHidden();
  await say("thanks");
  await expect(replies).toHaveCount(3);
  await expect(button("Stop")).toHaveCount(0);
  expect((await sent()).map((body) => body.interrupted)).toEqual([undefined, true, undefined]);
});

test("a failed reply shows a banner that can be dismissed", async () => {
  const error = (status: number, message: string, code: string) => ({
    status,
    json: { error: message, code },
  });
  const failures = [
    {
      reply: error(429, "Too many requests. Try again later.", "RATE_LIMITED"),
      banner: "Too many messages in a short time. Try again in a few minutes.",
    },
    {
      reply: error(500, "Something went wrong.", "INTERNAL"),
      banner: "Something went wrong.",
    },
    {
      reply: stream([{ type: "start" }, { type: "error", errorText: "raw detail" }]),
      banner: unfinished,
    },
    { reply: null, banner: unfinished },
    {
      reply: stream([
        { type: "start" },
        { type: "tool-input-available", toolCallId: "lost", toolName: "view_cart", input: {} },
      ]),
      banner: `The connection dropped before Genie finished. ${check}`,
    },
  ];
  await page.goto("/");
  const alert = page.getByRole("main").getByRole("alert");

  for (const [i, { reply, banner }] of failures.entries()) {
    await page.route("**/api/genie", (route) =>
      reply ? route.fulfill(reply) : route.abort("connectionreset"),
    );
    await say(`message ${i}`);
    await expect(alert).toHaveText(banner);
    await expect(button("Stop")).toHaveCount(0);
    if (i === failures.length - 1) await shot("9-genie-error");
    await button("Dismiss").click();
    await expect(alert).toHaveCount(0);
    await page.unroute("**/api/genie");
  }
  await expect(page.getByTestId("genie-reply").last()).toContainText(
    "Checked your cart · stopped before it answered",
  );
});

/** What a test needs to prove the second click or the key repeat really happened. */
interface Recorded {
  clicks: number[];
  repeats: boolean[];
}

async function record() {
  await page.evaluate(() => {
    const seen: Recorded = { clicks: [], repeats: [] };
    Object.assign(window, { seen });
    document.addEventListener("click", (event) => seen.clicks.push(event.detail), true);
    document.addEventListener("keydown", (event) => seen.repeats.push(event.repeat), true);
  });
}
const recorded = () => page.evaluate(() => (window as unknown as { seen: Recorded }).seen);

async function holdEnter(target: Locator) {
  await target.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
}

test("neither a double-click nor a held Enter confirms", async () => {
  const orders: string[] = [];
  const count = (request: { method(): string; url(): string }) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && /^\/api\/orders(\/[^/]+\/cancel)?$/.test(path)) {
      orders.push(path);
    }
  };
  page.on("request", count);
  expect((await page.request.delete("/api/cart")).ok()).toBe(true);
  await addDosa(6);
  const before = await orderCount();
  const preview = page.getByTestId("preview");
  async function previewIt() {
    await page.goto("/restaurants/R001");
    await button("Preview order", cart()).click();
    // The preview shows a moment before its button is enabled, and a disabled one can't be
    // focused.
    await expect(button("Confirm order · ₹2,058", preview)).toBeEnabled();
    await record();
  }

  await previewIt();
  // The control: without the guard, one held Enter clicks a button again and again.
  await page.evaluate(() => {
    const control = document.body.appendChild(document.createElement("button"));
    control.id = "control";
  });
  await holdEnter(page.locator("#control"));
  expect((await recorded()).clicks).toHaveLength(3);

  await previewIt();
  await button("Confirm order · ₹2,058", preview).dblclick();
  await expect(preview).toContainText("Press once more");
  await expect(button("Yes, place ₹2,058", preview)).toBeEnabled();
  expect((await recorded()).clicks).toEqual([1, 2]);

  await previewIt();
  await holdEnter(button("Confirm order · ₹2,058", preview));
  await expect(preview).toContainText("Press once more");
  await expect(button("Yes, place ₹2,058", preview)).toBeFocused();
  await expect(button("Yes, place ₹2,058", preview)).toBeEnabled();
  expect((await recorded()).repeats).toEqual([false, true, true]);
  expect((await recorded()).clicks).toHaveLength(1);
  expect(orders).toEqual([]);
  expect(await orderCount()).toBe(before);

  // A press of its own does place it.
  await button("Yes, place ₹2,058", preview).click();
  await expect(cart()).toContainText("Order placed: ₹2,058");
  expect(await orderCount()).toBe(before + 1);
  expect(orders).toEqual(["/api/orders"]);
  orders.length = 0;

  await page.goto("/orders");
  const order = page.getByTestId("order").first();
  const status = order.getByTestId("order-status");
  await expect(status).toContainText(/placed|accepted/);
  await record();
  await button("Cancel order", order).dblclick();
  await expect(button("Yes, cancel it", order)).toBeEnabled();
  expect((await recorded()).clicks).toEqual([1, 2]);

  await button("Keep it", order).click();
  await record();
  await holdEnter(button("Cancel order", order));
  await expect(button("Yes, cancel it", order)).toBeFocused();
  await expect(button("Yes, cancel it", order)).toBeEnabled();
  expect((await recorded()).repeats).toEqual([false, true, true]);
  expect(orders).toEqual([]);
  await expect(status).toContainText(/placed|accepted|preparing/);

  await button("Yes, cancel it", order).click();
  await expect(status).toHaveText("cancelled");
  expect(orders).toHaveLength(1);
  page.off("request", count);
});

test("an MCP token works as a bearer token until it is revoked", async ({ request }) => {
  await page.goto("/profile");
  await page.waitForLoadState("networkidle");
  await button("Create token").click();
  const token = (await page.getByTestId("mcp-token").innerText()).trim();
  const headers = { Authorization: `Bearer ${token}` };
  expect((await request.get("/api/cart", { headers })).status()).toBe(200);
  await button("Revoke all tokens").click();
  await expect(page.getByText("All your MCP tokens are revoked.")).toBeVisible();
  expect((await request.get("/api/cart", { headers })).status()).toBe(401);
});

test("logging out ends the session, and logging in brings it back", async () => {
  await button("Log out").click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/orders");
  await expect(page).toHaveURL(/\/login$/);

  await page.waitForLoadState("networkidle");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await expect(strip()).toHaveText(STRIP);
  await expect(page.getByRole("heading", { name: "What are we eating?" })).toBeVisible();
});

test("no page threw or logged an error", () => {
  expect(problems).toEqual([]);
});
