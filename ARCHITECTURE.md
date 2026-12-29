# Architecture

Twiggy Genie is one Next.js app on Postgres. Every way of ordering goes through one commerce engine, and the safety rules live there and in the Genie guard, not in a prompt.

## Components

```mermaid
flowchart TB
  web["Web UI<br/>6 routes"]
  client["External MCP client"]
  model["Model via OpenRouter"]
  eleven["ElevenLabs"]

  subgraph app["Next.js app (Vercel)"]
    rest["REST API<br/>/api/*"]
    mcp["MCP server<br/>/mcp, Streamable HTTP, no sessions"]
    genie["Genie<br/>/api/genie + guard"]
    voice["Voice proxy<br/>/api/stt, /api/tts"]
    tools["Tool layer<br/>lib/tools, 12 tools"]
    engine["Commerce engine<br/>lib/commerce"]
  end

  db[("Neon Postgres")]

  web -->|session cookie| rest
  web -->|session cookie, streamed reply| genie
  client -->|bearer token| mcp
  genie <-->|messages and tool calls| model
  web -->|session cookie, recording or reply text| voice
  voice <-->|audio and text| eleven
  genie --> tools
  mcp --> tools
  tools --> engine
  rest --> engine
  engine --> db
```

Genie calls the tool layer inside the same process, not over the MCP protocol. It shares the tool definitions, schemas and results with the MCP server.

| Folder | Holds |
|---|---|
| `lib/commerce/` | Search, menus, carts, orders, safety rules, delivery timing |
| `lib/tools/` | The 12 tool definitions, strict output schemas, one runner |
| `lib/mcp/` | MCP server and HTTP handling |
| `lib/genie/` | Chat loop, guard, intent reading, server-side memory, prompt, model failures and turn logs |
| `lib/auth/` | Passwords, tokens, rate limits, the eval token endpoint |
| `lib/voice/` | Speech in and out for the chat, Devanagari to Roman letters, and the `/api/stt` and `/api/tts` handlers |
| `lib/db/` | Schema, migrations, seeding |
| `app/`, `components/` | REST routes and the web screens |

## Commerce engine

Each function takes a context (database, user id, clock) and re-reads the profile on every call, so a profile change applies at once. A "no" is a value with a code, a message and details, not an exception. Writes run in one transaction, and a refusal rolls all of it back.

Order status is not stored. Each order has stage times (accepted, preparing, out for delivery, delivered), and the status is read from the clock.

## MCP server

- **Stateless.** Each request is checked and served on its own, by a server created for it. No session id is issued, so any instance can answer any request.
- **Auth on every request.** The bearer token is looked up each time, so a revoked token stops working at once.
- **Origin check** against DNS rebinding: a browser's `Origin` hostname must be localhost or listed in `MCP_ALLOWED_ORIGINS`. Clients that send none pass.
- **Both handshakes** work: `initialize` (2025-11-25) and `server/discover` (2026-07-28), tested with the official TypeScript client.
- **Refusals** come back as `isError: true` with `{ error, code, details }`, so a model can read why and correct itself.
- **Strict outputs.** Every result is parsed by its output schema. A field the schema does not list cannot leave the server.
- Responses are `no-store` and carry `X-Request-Id`.

## Code-level guardrails (M5)

A request or a model can add restrictions. It can never remove one from the profile.

| Rule | Enforced by |
|---|---|
| Saved allergens | Every dish is checked against them. Synonyms are mapped ("groundnut" is peanut, "seafood" is shellfish and fish) |
| One-order allergies ("my friend is allergic to eggs") | Stored server-side for the current order, added to the profile's, never written to the profile. A change voids earlier previews |
| Allergens with no dish data | Dishes naming the word are blocked, and adding or previewing needs `accept_unchecked_allergens`. `fish` is matched by dish name |
| Diet | `veg`: veg dishes only. `jain`: dishes flagged Jain friendly. `eggetarian`: everything but non-veg. `nonveg`: all |
| City | Only the profile's city. Other cities are refused |
| Closed restaurants | `is_open = false` is always refused. Opening hours too when `ENFORCE_OPENING_HOURS=true` |
| Stated budget | `preview_order` refuses a total above `budget`. In Genie the server reads the budget from the chat and also refuses adds above it. `preview_order` and `place_order` hold to that chat budget on the web, REST and MCP too |
| Profile budget | A warning on the preview, not a cap |
| Orders above ₹2,000 | `place_order` refuses without `confirm_large_order`. Genie asks twice |
| Cart limits | One restaurant per cart, at most 50 of a dish |

Search and menus filter by the same rules. The cart checks them when a dish is added or its quantity raised, at preview, and again at placement. Lowering a quantity and removing are always allowed.

## Confirmation and concurrency

The confirmation id is how "the user agreed to this order" becomes something code can check. A model cannot create one, reuse one or stretch one to a different cart.

```mermaid
sequenceDiagram
  participant U as User
  participant C as Client or Genie
  participant S as Server
  C->>S: preview_order
  S-->>C: confirmation_id, items, total
  C->>U: Place this order?
  U->>C: yes
  C->>S: place_order(confirmation_id)
  S->>S: lock cart, re-check everything, mark used
  S-->>C: order
```

`place_order` accepts the id only if all of this still holds:

| Bound to | Check |
|---|---|
| User | The confirmation belongs to the caller |
| Time | Under 10 minutes old |
| Single use | Unused. Marked used by a conditional update, and `orders.confirmation_id` is unique |
| Newest preview | No preview attempt since. Each one, refused or not, voids the user's earlier unused ids |
| Cart | Cart version unchanged. Every change raises it, and it never restarts |
| Address | Delivery address and point unchanged |
| Prices | Each unit price and the total unchanged |
| Budget | The total is within the budget last given to Genie |
| Safety | Diet, allergens, city and closed checks pass against the current profile |

A refusal leaves the confirmation unused and the cart as it was.

**Voiding.** `preview_order` first ends every unused confirmation the user has, in the same transaction, then tries the new preview. So a user who was shown a refusal cannot go on to place what they saw before. Placing a voided id gives `CONFIRMATION_EXPIRED`. Changing diet, allergens, city or address on the Profile page voids them too; a change to the profile budget does not. Setting or lowering a budget in a Genie chat does. A call the MCP schema rejects never reaches the engine and voids nothing. The cart itself does not change, so the web app asks `GET /api/orders/preview?confirmation_id=` whether the preview on screen is still live and removes its Confirm button if not. That route only reads: `place_order` decides.

- **One cart, one writer at a time.** Every cart change and placement takes a row lock (`SELECT ... FOR UPDATE`), so two calls for one user run one after the other.
- **Cancel** is one conditional update, so it cannot race the order leaving for delivery.
- **Genie offers** are locked and emptied when read, so one "yes" cannot be used twice.

## Genie orchestration

For each message the server:

1. Records any allergy the message names for this order, in English, Roman Hinglish or Devanagari, and lifts an order-only one it asks to remove, in English or Roman letters. An English or Hinglish list records every allergen word it knows. The saved profile is never changed.
2. Takes the pending offer from the last turn and reads the live cart and recent orders.
3. If the message is a "yes" to that offer, carries it out in code. No model call.
4. If the message asks to change a restriction and nothing changes, says so itself. No model call.
5. If the message only asks for the preview without ordering ("sirf preview dikhao", "place mat karna"), shows it, with no question after it. No model call, unless the cart holds an allergen the data cannot check.
6. Otherwise runs the model with 11 tools (never `place_order`), up to 6 steps and 45 seconds. The last step is given no tools, so it has to answer. Once two searches in a reply have found nothing, later steps have no search tool. The instructions state the time in India and the meal it is near (`lib/genie/time.ts`), from the same clock the engine uses.

**Lean turns.** `search_restaurants`, `get_menu`, `get_profile` or `view_cart` called again with the same arguments, with no other tool in between, is answered from the first call, and the model gets a one-line note instead of the same data. Empty fields, and each dish's repeat of its restaurant id, are left out of what the model reads. The screen still gets the full result.

**When it acts and when it asks.** The model may request any change. The guard runs it only if the user's own message asked for exactly that change: the dish named (or picked by its place in the last list), the quantity stated if not one. Anything else is held: the change is rehearsed in a transaction that is rolled back, and if it would succeed, the app writes the question itself ("Add 1 × ... ? Reply yes.").

- **Read-only guard.** Questions, browsing and hypotheticals ("what's in my cart?", "maybe add one") never count as asking for a change.
- **Dish variants.** "Fruit Custard (Special)" is never swapped for another variant, with or without its brackets, and a plain name means the plain dish. Where one restaurant sells it twice at different prices, the app asks which price and shows no preview until told. A price in the message ("at ₹124") settles it.
- **Atomic swaps.** In "replace X with Y", the removal waits and commits in the same transaction as the add. If the add is refused, nothing is removed.
- **Multi-step requests.** "Add it and show me the preview" survives a confirmation: the offer remembers the preview and runs it after the change.
- **Live state.** Each turn the model gets the current cart, with diet flags and allergens, and the last 3 orders, as data. Changes made with the app's buttons are therefore seen.
- **Offers expire.** An offer belongs to one chat, is answered only by the next message, lasts 10 minutes, and goes stale if the cart or profile changes.
- **No narration.** Sentences such as "Let me check the menu." are dropped from the reply, which streams sentence by sentence.
- **Failures.** A broken or timed-out stream leaves nothing for a later "yes". A turn where the model says nothing gets the app's own words, such as why a change was refused, or a fallback message.
- **Model errors.** They are told apart as rate limit, timeout or service fault, and the message says that the Restaurants page and cart still work. One more try is made only for a passing error that is not a 429, and never after a tool that changes the cart or an order has been called.
- **Turn log.** One JSON line per reply that ran the model or showed a preview: outcome, error kind and status, model, steps, tool calls, time and tokens. No message text, name, address or key.

## Voice

Voice sits outside Genie. What is spoken becomes text in the message box, so the chat request is the same whether it was typed or spoken.

- **Speech in** (`record.ts`, `stt.ts`): press the mic, speak, press again. The browser records up to 30 seconds and posts the file to `/api/stt`, which takes a signed-in user only, accepts up to 3 MB and asks ElevenLabs `scribe_v2` for the words, with no language named, so a speaker can mix English and Hindi. A transcript in Urdu script is asked for once more as Hindi, and Devanagari is then rewritten in Roman letters (`devanagariToHinglish.ts`), with no model call. If that fails, the raw words are kept. The key stays on the server, and the app does not store the recording. The words only go into the message box. Nothing is sent until the user presses Send, so a misheard "yes" confirms nothing.
- **Browser recognition** (`listen.ts`): the fallback for speech in, and the only way in a browser that cannot record. It runs in `en-IN`, continuous, so a pause doesn't cut a sentence off. A round ends after 2.5 seconds of silence, or 8 with nothing said, and says why when it hears nothing. With no key, a refused, failed or slow transcription, or past 30 recordings an hour per user, that recording is dropped, the screen asks the user to say it again, and this takes over for five minutes, or until the hourly allowance returns.
- **Speech out** (`player.ts`, `tts.ts`): off until turned on, and only replies that arrive after that are read. The browser posts the reply to `/api/tts`, which takes a signed-in user only, strips Markdown, links, emojis and ids, cuts at 350 characters and asks ElevenLabs `eleven_flash_v2_5` for MP3. The key stays on the server, and no audio is cached.
- **Fallback** (`speak.ts`, `text.ts`): with no key, a failed or slow call, or past 20 replies an hour per user, the browser's own voice reads the whole reply, in pieces of up to 170 characters. A stopped, lost or failed reply is not read at all.
- **Never both:** reading aloud ends listening. Pressing the mic, sending, turning replies off or moving to another screen stops the voice and the mic. So does `pagehide`, which covers a reload, a closed tab and the full load to the login page, where React runs no cleanup.
- **No connection:** a recording that cannot reach the server, or a `network` error from recognition, is said under the box, and the mic goes back to idle.

## Prompt injection

- The dataset has restaurant descriptions with injected instructions. The engine stores them and never selects them, and the strict output schemas would stop one anyway.
- The model cannot place an order, and a change it was not asked for is held.
- The browser's chat history is untrusted: only its text is read. Offers, budgets and one-order allergies live in the database.
- The prompt also says that names and live state are data, but no rule above depends on it.

## Data model

| Table | Holds |
|---|---|
| `users` | Credentials, diet, allergens, city, budget, address |
| `auth_tokens` | SHA-256 token hashes, kind (`session` or `mcp`), expiry, revocation |
| `restaurants`, `dishes` | The dataset, with check constraints (for example, Jain friendly implies veg) |
| `carts`, `cart_items` | One versioned cart per user, quantities 1 to 50 |
| `order_confirmations` | Id, user, cart version, total, snapshot, expiry, used time |
| `orders`, `order_items` | Stage times, and dish names and prices as they were when ordered |
| `genie_state` | Pending offer, dishes shown, stated budgets, one-order allergies |
| `rate_limits` | Counters per window |

Migrations are in `lib/db/migrations/`:

| Migration | Adds |
|---|---|
| `0000_little_paladin` | Enums and all core tables |
| `0001_chemical_lila_cheney` | `genie_state` |
| `0002_sharp_mongu` | Stated budgets |
| `0003_heavy_deathbird` | One-order allergies |

## Security boundaries

- **Passwords:** scrypt (N=2^15, r=8, p=3), compared in constant time, with a decoy for unknown emails.
- **Tokens:** random, stored only as hashes, valid 7 days. `/mcp` takes only MCP bearer tokens. The web app and Genie take only the session cookie. The commerce API takes either.
- **Browser:** the cookie is `HttpOnly`, `SameSite=Lax` and `Secure` in production. `POST` and `PATCH` requests from the web app must be JSON, except the recording sent to `/api/stt`, a multipart form. `SameSite=Lax` keeps the cookie off such a post from another site.
- **Other tabs:** on returning to a tab, the app asks `GET /api/profile`, and if that answers it refreshes the server-rendered parts, so the Safety Strip shows the saved profile. The chat and other client state stay. A different user ID starts an empty chat, and a signed-out answer goes to the login page. Offline or on a server fault nothing is refreshed, because a failed refresh would reload the page.
- **Rate limits:** eval tokens 60 per hour per IP, signups 10 per hour per IP, failed logins 10 per 15 minutes per IP and email (50 per IP), Genie 30 messages per 10 minutes per user, natural voice 20 replies per hour per user, voice input 30 recordings per hour per user.
- **Errors:** database values are kept out of responses and logs. Secrets come only from environment variables.

What is **not** protected:

- An MCP client is trusted to have asked its user before `place_order`, `confirm_large_order` and `accept_unchecked_allergens`.
- `POST /api/eval/token` is open to anyone, so that judges can use it. Only the rate limit bounds it.
- `/mcp` and the commerce API have no rate limit of their own.

## Verification

- **Tests:** 1816 unit and integration tests in 27 files, on an in-memory Postgres with a scripted model.
- **Eval (M6), a historical benchmark run of 2026-12-27 at commit `bba9b80`:** all 40 sample intents with a real model. 38 passed (95%), with 0 constraint violations, 3.52 tool calls per intent, and 4,474 ms average / 12,440 ms p95 per model reply. The run cost $0.036.
- **Since that run:** #14, #16, #21 and #34 passed with the real model after the fixes for them, before the two-empty-search limit was added. The code has changed again and the eval has not been rerun.

The scoring, the two failures and what the numbers leave out are in [README.md](README.md#evaluation-m6).

## Deployment

Vercel runs the Next.js app, Neon holds the data. The database pool is small (5) and registered with Vercel so idle connections close cleanly. The Genie route may run for up to 60 seconds. Migrations and seeding are run by hand. Setup steps and tests are in [README.md](README.md).
