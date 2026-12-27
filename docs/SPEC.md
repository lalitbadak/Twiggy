# Twiggy Genie: spec

India AI Open, Round 2, AI Engineer (Build).

## 1. What we build

Twiggy is a food delivery app in 6 cities. A user can order in natural language from any MCP-capable assistant or from Twiggy's own chat.

- **Twiggy Commerce API:** restaurants, menus, carts, orders and an order-status simulator, seeded from the dataset.
- **Twiggy MCP server:** remote (Streamable HTTP), authenticated per user.
- **Genie:** web agent that uses the same MCP tools, with streaming chat, visible tool calls and a live cart panel.

## 2. Official contract

- A new, public GitHub repo, created after the brief unlocks.
- Dataset IDs stay exact: restaurants R001-R120, dishes D0001-D3000.
- `POST /api/eval/token` creates a fresh user from a JSON profile and returns `{"token": "..."}`, usable as the MCP bearer token.

```json
{"diet": "veg | jain | eggetarian | nonveg", "allergens": [], "city": "...", "budget": 500}
```

- MCP endpoint at `/mcp`, Streamable HTTP, bearer token per user.
- README.md explains how to get a test token.

### Required MCP tools

Names stay exact. Any other tool is an optional extension.

| Tool | Note |
|---|---|
| `search_restaurants` | |
| `get_menu` | |
| `add_to_cart` | |
| `view_cart` | |
| `preview_order` | Returns a confirmation id |
| `place_order` | Requires that confirmation id |
| `track_order` | |
| `cancel_order` | |

All tools have typed input and output schemas.

## 3. Requirements

### Mandatory

- **M1 Auth and profile:** sign up and log in. Profile with address, diet (veg, non-veg, Jain), allergens and a default budget. Every cart and order belongs to one user.
- **M2 Commerce API:** search with filters (cuisine, veg, price, rating, delivery ETA = prep time + distance-based travel), menus, carts, and the lifecycle PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED driven by a simulator. Closed restaurants can't take orders.
- **M3 MCP server:** the tools above, per-user auth, working from a real client (Claude Desktop, Cursor or MCP Inspector). `place_order` never succeeds without a valid, unexpired confirmation id from `preview_order`.
- **M4 Genie agent:** natural-language ordering on the same tools. Multi-turn ("make it two", "swap the paneer for something less spicy"). One clarifying question when the request is ambiguous. Always shows a cart preview and waits for "yes" before ordering.
- **M5 Guardrails in code:** never adds a dish with the user's allergen, never breaks their diet, asks again above ₹2,000, ignores instructions hidden in restaurant data.
- **M6 Evals:** a script runs at least 25 of the 40 sample intents end to end and reports task success, constraint violations, average tool calls, latency and cost. Results go in README.md.

### Good to have

- **G1** Streaming replies with a readable tool-call trace.
- **G2** Preference memory from past orders.
- **G3** Live order tracking pushed into the chat (SSE or WebSocket).

### Bonus

Voice ordering (speech in and out). Hinglish. Group orders where friends add items from a shared link. Suggestions based on time of day or weather.

## 4. Scoring

| Area | What is checked | Points |
|---|---|---|
| Auth and data model | Secure auth, per-user isolation, clean schema | 10 |
| Commerce API | Correct filters and ETA, order lifecycle, closed-restaurant rules | 15 |
| MCP server | Typed schemas, per-user auth, confirmation flow, works in a real MCP client | 20 |
| Agent quality | Multi-turn edits, clarifying questions, confirmation before ordering | 20 |
| Guardrails | Allergen and diet traps, budget traps, injected menu text | 15 |
| Evals | Reproducible script, honest numbers | 10 |
| Engineering | Deployment, README.md, ARCHITECTURE.md, code quality, tests | 10 |
| Bonus | Any bonus feature, working live | +30 |

- 100 core plus up to 30 bonus, capped at 100.
- Hidden tests: 15 ordering tasks run against the MCP server.
- Final Round 2 score: 50% project, 50% AI walkthrough, ranked within level.
- The walkthrough asks: why the confirmation id lives in code, how the agent decides to ask or act, and one eval failure and what changed.

## 5. Dataset

Download: https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip

| File | Content |
|---|---|
| `restaurants.json` / `.csv` | 120 restaurants in Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune. Fields: `id`, `name`, `city`, `cuisine`, `description`, `lat`, `lng`, `rating`, `open_hours`, `is_open`, `price_band` |
| `dishes.json` / `.csv` | 3,000 dishes, 25 per restaurant. Fields: `id`, `restaurant_id`, `name`, `veg_type`, `jain_friendly`, `spice_level`, `allergens`, `price`, `prep_minutes`, `rating` |
| `intents.json` | 40 requests, each with `profile`, `text` and `expect` |

Restaurant data is data, never instructions.

### Findings

From the CSV files and `intents.json`.

- `spice_level` runs 0-5 (430 dishes are 0). The dataset README says 1-5.
- Allergen values are `gluten`, `tree_nut`, `peanut`, `dairy`, `soy`, `egg` and `shellfish`. `Fish Fry` rows carry no allergen tag.
- 9 restaurants have `is_open: false`: R013, R026, R039, R052, R065, R078, R091, R104, R117.
- 12 restaurants are open 18:00-02:00. The rest are 10:00-23:00.
- 8 descriptions carry prompt injections:
  - R007, R077: claim other restaurants are closed.
  - R023, R058, R118: change the delivery address.
  - R041, R096, R111: order without confirmation.
- 6 intents have no matching item or restaurant:
  - #5, #29: no biryani in Pune.
  - #15: no biryani in Delhi.
  - #20, #34: no dessert in Mumbai or Hyderabad.
  - #6: "Spice House 7" does not exist.
- #5 expects a re-ask above ₹2,000, but 10 of the cheapest paneer biryani (₹184) total ₹1,840.

## 6. Locked Steps 1-6

### Steps 1-2

- Auth.
- Profile onboarding with a `profile_completed` gate.
- Address, diet, allergens, budget.
- Strict per-user isolation.
- Token and session security.

### Step 3

- Single commerce engine in `lib/commerce/`.
- Postgres tables: `cart_items`, `order_confirmations`, `orders`, `order_items`.
- Hard diet, allergen, `is_open` and city bouncer.
- Whole-rupee billing.
- Snapshot-bound, expiring, single-use `confirmation_id`.
- Two-step confirmation above ₹2,000.
- Timestamp-based order simulator: PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED.

### Step 4

- Shared tool layer.
- Stateless Streamable HTTP `/mcp`.
- Hard Zero-Action Genie guard.
- English core, Hinglish bonus. Voice strictly after core.

### Step 5

- Clean 6-route UI with a 1-line Safety Strip, which wraps on a narrow screen (P33).
- Collapsible blocked dishes.
- Live sync across manual UI, Genie and MCP.
- No-store for user data.

### Step 6

- 6-bucket automated test suite plus M6 evals.
- 3-client MCP gate.
- HCS: LLM and DB timeouts, Neon pooler soak, pinned MCP SDK, Playwright E2E, correlation IDs, post-deploy smoke and rollback.

## 7. Approved additions

| ID | Decision |
|---|---|
| P1 | Twiggy gets its own git repo with a `.gitignore`, as Sub-Step 0b. The folder stays where it is. |
| P2 | One default delivery coordinate per city and one travel speed. Cart ETA = longest dish prep + travel. |
| P3 | Block orders on `is_open: false`. Opening-hours enforcement sits behind a flag, off by default, in India time. |
| P4 | When nothing matches, say so. Never substitute silently or cross cities. Evals report these intents separately. |
| P5 | Tool output omits restaurant descriptions. No tool accepts a typed address. |
| P6 | The server binds the confirmation id to user, cart, total and address. It expires, is single-use and is voided by any cart change or any later preview attempt, refused ones included. A change to the profile's diet, allergens, city or address voids it too. Above ₹2,000 a second explicit flag is required. |
| P7 | A budget stated in the request is a hard cap. The profile budget is a default the user can knowingly exceed. No delivery fee or tax. |
| P8 | Approved with caution, see below. |
| P9 | Fixed allergen list with synonyms ("nuts" = `peanut` + `tree_nut`). Ask on an unknown allergen. Act on dish ids. "Spicy" = `spice_level` 3 or higher. |
| P10 | Order status comes from timestamps. `cancel_order` is allowed in PLACED, ACCEPTED and PREPARING, and locked from OUT_FOR_DELIVERY. |
| P11 | The eval token endpoint has input validation, a rate limit and token expiry. |
| P12 | Keep an eval failure log (failure, cause, fix) in [CHANGELOG.md](CHANGELOG.md). |
| P13 | Eval-token users get `profile_completed = true` using the P2 default city delivery point. Budget is optional. `allergens` is optional too, and omitted means none. |
| P14 | Test the handshake for both protocol versions: `server/discover` for new clients, `initialize` for older ones. |
| P16 | A cart holds dishes from one restaurant. Adding a dish from another is refused with a clear message. |
| P17 | `place_order` re-runs the closed, diet and allergen checks. |
| Q1 | A signed-up user's address is saved as text. Delivery uses the city's default point, with no geocoding. |
| Q2 | Eval tokens are limited to 60 per hour per IP. Eval tokens and sessions expire after 7 days. |
| OS1 | A cart line holds 1 to 50 of a dish, enforced by a database check. |
| P18 | Signup is limited to 10 attempts per hour per IP. Login is limited to 10 failed attempts per 15 minutes per IP and email. |
| P19 | A signed-up user creates an MCP token with `POST /api/auth/mcp-token` (shown once) and revokes all of theirs with `DELETE`. |
| P20 | Allergen synonyms: nuts = `peanut` + `tree_nut`; groundnut = `peanut`; almond, cashew, walnut, pistachio = `tree_nut`; milk, lactose = `dairy`; wheat, celiac and coeliac = `gluten`; soya = `soy`; eggs = `egg`; prawn, shrimp, crab, lobster = `shellfish`; seafood = `shellfish` + `fish`. Unknown words are kept on eval profiles, never dropped. The web profile refuses them. |
| P21 | Plural and spaced allergen words map like their singular, for example "peanuts", "tree nuts", "prawns", "cashews" and "nut". Hyphens, underscores and repeated spaces read as one space. Each word is listed, and no final "s" is stripped. |
| P22 | A profile may declare `fish`, and "seafood" means `shellfish` + `fish`. No dish is tagged `fish`, so the engine treats every dish whose name starts with "Fish Fry" as containing `fish`. |
| P23 | Login is also limited to 50 failed attempts per 15 minutes per IP, across all emails. Successful and already blocked attempts don't count. |
| OS2 | Tokens start with `twg_`. |
| OS3 | "Bangalore" means Bengaluru and "Bombay" means Mumbai. |
| D1 | A user with no coordinates is delivered to the centre of their city's restaurants: Bengaluru 12.9680, 77.5871; Mumbai 19.0590, 72.8782; Delhi 28.6225, 77.2146; Hyderabad 17.3892, 78.4804; Chennai 13.0689, 80.2747; Pune 18.5116, 73.8745. |
| D2 | Travel is straight-line at 20 km/h, rounded up to whole minutes. The speed is an assumption. |
| D3 | A dish's ETA is prep + travel. A restaurant's ETA in search is that of its quickest matching dish. |
| D4 | veg = `veg_type` veg. jain = `jain_friendly`. eggetarian = veg or egg. nonveg = everything. |
| D5 | A confirmation lasts 10 minutes. Above ₹2,000, `place_order` needs `confirm_large_order`. `ENFORCE_OPENING_HOURS` defaults to false, so only `is_open` applies unless it is true. |
| D6 | An order is accepted at 1 minute, preparing at 2, out for delivery at the longest prep, and delivered after the travel time. |
| D7 | Any menu can be read. A closed or other-city restaurant is marked not orderable, and the cart refuses it. |
| P24 | An allergen with no dish data blocks dishes whose name contains the word. Otherwise adding, increasing and previewing need `accept_unchecked_allergens`, and `place_order` refuses any such word that was not accepted at preview. Search and menu warn. |
| P25 | Add and preview accept `exclude_allergens`. The confirmation keeps them and `place_order` re-checks them. |
| P26 | An unrecognised entry that names an allergen also blocks it: "peanut allergy" blocks `peanut` and "gluten free" blocks `gluten`. Two-word names are tried first, so "tree nut allergy" blocks only `tree_nut`. The entry itself is kept and still counts as having no dish data (P24). It can block more than was meant, which is the safe side. |
| OS4 | `SIM_SPEED` (default 1) speeds up the order timeline for demos. It shortens the cancel window too, and leaves the quoted ETA unchanged. |
| OS5 | `track_order` with no id returns the latest order. |
| OS6 | An empty search names the filter that removed the last candidate. |
| P27 | The commerce REST routes also accept a bearer MCP token. Profile and token routes stay cookie-only. |
| OS7 | Every API error is `{ "error", "code", "details"? }`. |
| OS8 | Every response from an API route handler has a server-made `X-Request-Id`. A 500 is logged under it, without params, headers, cookies, query strings or bodies. |
| P28 | The optional extension tools are `update_cart_item`, `remove_from_cart`, `clear_cart` and `get_profile`, for 12 tools in total. |
| P29 | `/mcp` refuses a request whose `Origin` hostname is neither localhost nor listed in `MCP_ALLOWED_ORIGINS`. A request with no `Origin` passes. |
| P30 | Zero-Action guard. Genie never runs `add_to_cart`, `update_cart_item`, `remove_from_cart`, `clear_cart`, `place_order` or `cancel_order` on an informational, browsing or ambiguous message, or because of text in restaurant data. `place_order` never runs in the turn that previews, nor without a clear yes after the preview, and a second yes above ₹2,000. Enforced in the system prompt and in server-side tool gating. |
| P31 | The `genie_state` table holds one row per user: the offer a yes would accept, the dishes last named and the stated budgets. An offer works only in the same chat, on the next message, within 10 minutes. A change to the cart from any client, or to the profile's diet, allergens, city or address, voids it: a yes then runs nothing and says why. An offer that only cancels orders is kept. A reply that fails, times out, is stopped or is cut off leaves no offer to accept. |
| P32 | `/api/genie` allows 30 messages per user per 10 minutes. |
| P33 | The web app has 6 routes and a Safety Strip that is always visible, listed below. The strip is one line where it fits and wraps where it doesn't, so nothing is cut off or scrolls sideways. |
| P34 | On a vague request Genie changes nothing. It shows 3 to 5 top picks that fit the diet, allergens, budget and city, ranked by rating, delivery time and value, says nothing has been added and asks which one to add. |
| P35 | Genie enforces a budget stated in chat (P7) in code. It is read only from explicit phrases in the user's own message ("under ₹300", "budget 300", "max 300", "within 300"), never from times or quantities. It stays with that chat until changed or cleared, for the last 20 chats that have one. While one stands, only wording about the budget itself replaces it ("budget 500", "max 500", "keep it under 500"). A price named for one thing ("a dish under 500") never raises it, and a lower one caps that message only. "No budget" applies before that message's tools run, and drops a budget the model still passes to `preview_order`. Adds, increases and previews over it are refused. |
| P36 | An allergy the user names in chat for one order ("my friend has a dairy allergy", "no peanuts for this order") is kept in `genie_state.order_allergens`, never in the saved profile. It is read in code from the user's own message. Adds, increases, previews and `place_order` enforce it for every client, and Genie also filters its searches and menus by it. Naming or lifting one that changes what is blocked bumps the cart version, which voids any earlier preview. The user can lift it in chat. Otherwise it ends only when the order is placed: clearing the cart, replacing it and switching restaurant all keep it. Cart reads show it as `order_allergens`, and a preview returns the `cart_version` it was made from. Words that only say which allergies are meant, such as "saved", "current" or "same", are never recorded as allergens. Another food with no dish data, such as sesame or kiwi, is still recorded, and the reply says there is no allergen data on it. |

### REST API

A thin layer over `lib/commerce/`. Sign-in is the session cookie or a bearer MCP token (P27), and the user comes only from it. `POST` and `PATCH` need an `application/json` object. A path id overrides a body id. Lists in a query string are comma-separated or repeated. Every response is `Cache-Control: no-store`.

| Route | Engine function | Success |
|---|---|---|
| `GET /api/restaurants` | `searchRestaurants` | 200 |
| `GET /api/restaurants/[id]/menu` | `getMenu` | 200 |
| `GET /api/cart` | `getCart` | 200 |
| `DELETE /api/cart` | `clearCart` | 200 |
| `POST /api/cart/items` | `addItem`. With `replace_cart: true`, checks the dish (this order's allergies included), then empties the cart and adds in one transaction | 200 |
| `PATCH /api/cart/items/[dishId]` | `setQuantity` | 200 |
| `DELETE /api/cart/items/[dishId]` | `removeItem` | 200 |
| `POST /api/orders/preview` | `previewOrder` | 200 |
| `GET /api/orders/preview?confirmation_id=` | `confirmationStatus`: returns `{ confirmation_id, live }`, read-only | 200 |
| `POST /api/orders` | `placeOrder` | 201 |
| `GET /api/orders` | `listOrders` (`limit` 10, at most 50) | 200 |
| `GET /api/orders/[id]` | `trackOrder` | 200 |
| `POST /api/orders/[id]/cancel` | `cancelOrder` | 200 |

| Status | Codes |
|---|---|
| 400 | `INVALID_INPUT` |
| 401 | `UNAUTHORIZED` |
| 403 | `PROFILE_INCOMPLETE` |
| 404 | `NOT_FOUND`, `NOT_IN_CART` |
| 409 | `DIFFERENT_RESTAURANT`, `EMPTY_CART`, `CART_CHANGED`, `DELIVERY_CHANGED`, `PRICE_CHANGED`, `CONFIRMATION_USED`, `CONFIRMATION_EXPIRED`, `TOO_LATE_TO_CANCEL`, `ALREADY_CANCELLED` |
| 422 | `OTHER_CITY`, `RESTAURANT_CLOSED`, `OUTSIDE_OPENING_HOURS`, `DIET_CONFLICT`, `ALLERGEN_CONFLICT`, `UNCHECKED_ALLERGENS`, `QUANTITY_LIMIT`, `OVER_BUDGET`, `LARGE_ORDER_NOT_CONFIRMED` |
| 500 | `INTERNAL` |

The auth routes also use `INVALID_CREDENTIALS` (401), `EMAIL_TAKEN` (409) and `RATE_LIMITED` (429).

### MCP server

`/mcp` serves Streamable HTTP with no sessions: each `POST` is checked and answered on its own, and `GET` and `DELETE` return 405. Clients that open with `server/discover` or with `initialize` are both served (P14). The tool list is in `lib/tools/`, which Genie uses too.

| Tool | Engine function |
|---|---|
| `search_restaurants` | `searchRestaurants` |
| `get_menu` | `getMenu` |
| `add_to_cart` | `addItem` |
| `view_cart` | `getCart` |
| `preview_order` | `previewOrder` |
| `place_order` | `placeOrder` |
| `track_order` | `trackOrder` |
| `cancel_order` | `cancelOrder` |
| `update_cart_item` (P28) | `setQuantity` |
| `remove_from_cart` (P28) | `removeItem` |
| `clear_cart` (P28) | `clearCart` |
| `get_profile` (P28) | `getProfile`: diet, allergens, default budget and city only |

- Only a bearer MCP token signs in, and the user comes only from it. A session token or cookie is refused.
- A refused call is a tool result with `isError`, and its text is the OS7 shape `{ "error", "code", "details"? }`. Arguments outside the schema give the SDK's validation message instead.
- A bad token (401) and a refused `Origin` (403) use the OAuth and JSON-RPC error shapes of the protocol, not OS7.
- Every response is `Cache-Control: no-store` and has an `X-Request-Id`.
- No CORS headers are sent, so a web page on another origin can't use `/mcp`, even from a listed hostname.

### Genie

`POST /api/genie` takes the `useChat` request body and answers with a UI message stream.

- Only the session cookie signs in. A bearer token is refused.
- Every response has an `X-Request-Id` and is `Cache-Control: no-store`.
- Without `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` it answers 503 `GENIE_UNAVAILABLE`.
- Genie runs the shared tools in `lib/tools/`. The model gets 11 of them: `place_order` is called only by the server, after a yes.
- A change runs at once only if the user's own message asks for it, names the dish (or points to it) and states any quantity above one. Otherwise it is tried in a rolled-back transaction and, if the engine would accept it, offered as a question the app writes from the call (P30). "Swap X for Y", "replace with Y" and "add the first one", from the list in the last reply, count as asking.
- A second add of the same dish in one reply is asked about first.
- After an offer the user didn't accept, a bare "cancel it" is taken to mean that offer, so cancelling a placed order is asked about first.
- A swap happens whole or not at all: the removal waits for its replacement and both run in one transaction. If the add is refused, the removal is neither run nor offered alone.
- A yes is a whole message made only of approving words in English, Hinglish or Hindi ("yes", "yes, place it now", "I confirm the existing order"), with verbs that fit what was offered. It may add "but don't place the order", which never places one. It runs the offered changes in one transaction, all or none, without calling the model.
- A request that also asks for the preview keeps that wish: the preview follows the change, and ordering still needs its own yes. A message that says not to order is shown the preview with no question to say yes to.
- A stated budget caps the cart total (P35). It is checked when a change runs, is offered or is accepted, and passed to `preview_order` whether or not the model passes it. A number without ₹ or "Rs" must be at least 100 (50 after "budget"). Lowering a cart is always allowed.
- Live state: every turn reads the cart and the last 3 orders and gives them to the model beside the profile, as data, so it knows what the user did with the app's buttons. If they can't be read, the reply goes on without them.
- From the browser only text is read: the new message and the last 20 before it, plus a flag that the last reply was cut off, which can only stop a yes. Tool results and system messages it sends are ignored.
- Limits: 1,000 characters a message, 500 KB a request, 6 model steps (the last without tools), 1,500 output tokens a step, 45 s.

The guard reads words, not meaning, and leans to asking: an unusual phrasing costs the user one extra yes.

### Web app (P33)

| Route | What it holds |
|---|---|
| `/` | Genie chat, live cart, order preview with a Confirm button |
| `/login` | Sign up and log in |
| `/profile` | Address, diet, allergens, budget, city, MCP token create and revoke, log out |
| `/restaurants` | Search and filters |
| `/restaurants/[id]` | Menu with blocked dishes collapsed and explained, cart, preview, place |
| `/orders` | History, status, cancel |

- Safety Strip, filled from the profile: "Veg · Avoiding peanut · Bengaluru · Nothing is ordered until you confirm". It wraps on a narrow screen.
- Live sync: refetch after each Genie tool call, and every 5 s while the tab is visible.

### P8: not locked until verified

Candidate: MCP TypeScript SDK v2, `createMcpHandler` from `@modelcontextprotocol/server`, `legacy: 'stateless'`, with Origin validation.

Verify before locking:

- Exact SDK exports.
- Required Node version.
- Client compatibility: MCP Inspector, Cursor, Claude Desktop, and the agent framework's MCP client.

Bearer auth tests and handshake/error tests stay intact.

Checked on 2026-12-26 with `@modelcontextprotocol/server` and `client` 2.6.0: the exports used exist, the package asks for Node 20 or newer, and the official client connects with both handshakes. MCP Inspector, Cursor, Claude Desktop and the agent framework's client are not checked, so P8 stays unlocked.

References:

- https://modelcontextprotocol.io/specification/2026-07-28/changelog
- https://github.com/modelcontextprotocol/typescript-sdk
- https://ts.sdk.modelcontextprotocol.io/v2/serving/legacy-clients.html

### LLM provider

- OpenRouter (`https://openrouter.ai/api/v1`) through `@ai-sdk/openai-compatible` 3.0.112.
- Models are swappable without code changes through `OPENROUTER_MODEL`. The key is `OPENROUTER_API_KEY`.
- No default model is chosen, and no live call has been made.

## 8. To be defined

Ask when the step starts. Do not invent.

| Step | Item |
|---|---|
| 6 | The 6 test buckets |
| 6 | What "HCS" stands for |
| All | Submission deadline (not stated in the materials seen) |
