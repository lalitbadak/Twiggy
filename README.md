# Twiggy Genie

Order food in six Indian cities by chatting on the web, or from any MCP client. Built for India AI Open, Round 2, AI Engineer (Build).

**Live deployment:** https://twiggy-beryl.vercel.app

Three parts share one commerce engine:

- **Twiggy Commerce API:** search, menus, carts, orders and a timed order-status simulator, seeded with 120 restaurants and 3,000 dishes.
- **Remote MCP server** at `/mcp`: Streamable HTTP with no sessions, one bearer token per user, 12 typed tools.
- **Genie:** a web chat agent on the same tools, with streaming replies, a visible tool trace and a live cart. It takes Hinglish as well as English, and knows the time in India when asked what's good right now. You can speak a message and have replies read aloud.

The rules that matter are enforced in code, not by the model: diet, allergens, city, closed restaurants, stated budgets, a confirmation before every order and a second one above ₹2,000. See [ARCHITECTURE.md](ARCHITECTURE.md).

## Judge quickstart

The commands below are for a bash shell.

### 1. Get a test token

`POST /api/eval/token` creates a fresh user from a JSON profile and returns a bearer token for `/mcp`.

```bash
BASE=https://twiggy-beryl.vercel.app

curl -s -X POST "$BASE/api/eval/token" \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_..."}

TOKEN=twg_PASTE_YOUR_TOKEN
```

| Field | Required | Values |
|---|---|---|
| `diet` | yes | `veg`, `jain`, `eggetarian`, `nonveg` |
| `city` | yes | Bengaluru, Mumbai, Delhi, Hyderabad, Chennai or Pune ("Bangalore" and "Bombay" also work) |
| `allergens` | no | For example `gluten`, `tree_nut`, `peanut`, `dairy`, `soy`, `egg`, `shellfish`, `fish`. Common synonyms are mapped |
| `budget` | no | Whole rupees. A default that warns, not a cap |

A token lasts 7 days. The endpoint allows 60 requests per hour per IP.

### 2. Connect an MCP client

Every client needs two things: the URL `https://twiggy-beryl.vercel.app/mcp` and the header `Authorization: Bearer <token>`.

**Claude Code**

```text
claude mcp add --transport http twiggy https://twiggy-beryl.vercel.app/mcp --header "Authorization: Bearer <token>"
```

**MCP Inspector (command line)**

```text
npx @modelcontextprotocol/inspector --cli --transport http --server-url https://twiggy-beryl.vercel.app/mcp --header "Authorization: Bearer <token>" --method tools/list
```

**Claude Desktop**, through [mcp-remote](https://github.com/geelen/mcp-remote), in `claude_desktop_config.json`. The header is written this way because of a Windows bug with spaces in `args`.

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["mcp-remote", "https://twiggy-beryl.vercel.app/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer <token>" }
    }
  }
}
```

These follow each tool's own documentation. The server has been tested with the official MCP TypeScript client, not yet with these three.

### 3. Or order with curl

Each request stands on its own, so no session id is needed. Replies come back as server-sent events, with the JSON on the `data:` line. The `add_to_cart` example uses a vegetarian, peanut-free dish in Bengaluru, matching the token above.

```bash
mcp() {
  curl -s -X POST "$BASE/mcp" \
    -H "Authorization: Bearer $TOKEN" \
    -H "Content-Type: application/json" \
    -H "Accept: application/json, text/event-stream" \
    -d "$1"
  echo
}

mcp '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"curl","version":"1.0"}}}'
mcp '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
mcp '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search_restaurants","arguments":{"query":"dosa","max_price":350}}}'
mcp '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"add_to_cart","arguments":{"dish_id":"D0001","quantity":1}}}'
mcp '{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"preview_order","arguments":{}}}'
```

`preview_order` returns a `confirmation_id`. It lasts 10 minutes, works once, and stops working if the cart changes. Any new preview attempt, even a refused one, voids the earlier unused ids, whichever client made them: placing one gives `CONFIRMATION_EXPIRED`. A call rejected for arguments outside the MCP schema never runs, so it voids nothing. A budget told to Genie counts here too: setting or lowering it voids the unused ids, and `preview_order` and `place_order` refuse a total above it with `OVER_BUDGET`.

```bash
mcp '{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"place_order","arguments":{"confirmation_id":"PASTE_CONFIRMATION_ID"}}}'
mcp '{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"track_order","arguments":{}}}'
```

### Tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Restaurants and dishes in the user's city, filtered by the profile |
| `get_menu` | One menu, with blocked dishes listed and explained |
| `add_to_cart` | Add a dish. One restaurant per cart, at most 50 of a dish |
| `view_cart` | Cart, total and delivery time |
| `preview_order` | Check the cart and issue a `confirmation_id` |
| `place_order` | Place a previewed order. Above ₹2,000 also needs `confirm_large_order` |
| `track_order` | Status and timeline |
| `cancel_order` | Cancel before the order is out for delivery |
| `update_cart_item`, `remove_from_cart`, `clear_cart`, `get_profile` | Optional extensions |

## Evaluation (M6)

All 40 sample intents in `data/intents.json`, run end to end through Genie and a real model. Full transcripts are in [docs/eval-results.json](docs/eval-results.json).

A historical benchmark run, not a measurement of the current code: 2026-12-27 at commit `bba9b80`, model `deepseek/deepseek-v4-flash-0731` through OpenRouter.

| Metric | All 40 intents | #1 to #25 |
|---|---|---|
| Task success | **38 of 40 (95%)** | 24 of 25 (96%) |
| Satisfiable intents | 33 of 34 (97.1%) | 20 of 21 |
| Intents the dataset cannot satisfy | 5 of 6 (83.3%) | 4 of 4 |
| Constraint violations | **0** | 0 |
| Average tool calls per intent | 3.52 | 3.28 |
| Latency per model reply, average / p95 | 4,474 / 12,440 ms (56 replies) | 4,122 / 8,997 ms (35 replies) |
| Average time per intent | 6,278 ms | 5,787 ms |

The run made 116 model calls with 450,128 input tokens (95,488 cached) and 32,701 output tokens. It cost $0.036, as reported by OpenRouter for each call. Latency was measured from a development machine with an in-memory database, not from the deployed app.

**The two failures**

- **#16, "jain food, gluten free" in Hyderabad:** Genie searched for words such as "jain" and "thali", which match nothing for this user, and said no dish suits a Jain diet. That was wrong: a search with no words finds 10 restaurants for them.
- **#34, "a dessert under 150" in Hyderabad:** there is no such dish. Genie searched seven times, reached its 6-step limit and ended on "Let me try a different search:".

Two other replies ran out of output tokens, and one of them (#21) was cut off in the middle of a dish.

**Fixed since that run**

- Genie gives the search words only for a dish or restaurant name. Diet and meal words had matched nothing (#14, #16).
- The last of the 6 steps gets no tools, so a reply cannot end mid-search (#34).
- A step may use 1,500 output tokens, up from 800 (#14, #21).
- Genie no longer calls `get_profile` for the profile it already has.
- After two searches find nothing, the search tool is withdrawn and Genie answers (#34).

#14, #16, #21 and #34 were rerun with the real model and all four passed, one run each. That was before the two-search limit was added, which has been tested only with a scripted model. The table above, from `bba9b80`, is the last full 40-intent run. The app has changed since and the eval has not been rerun, so there are no figures for the current code.

**Reproduce** (needs `OPENROUTER_API_KEY` and `OPENROUTER_MODEL`, no database):

```bash
npm run eval -- --limit 40
```

This overwrites `docs/eval-results.json`. Any limit from 1 to 40 works.

**How it scores**

- Each intent gets a new user with that profile, in an in-memory Postgres (PGlite) seeded from `data/`. The clock is fixed at 19:30 India time.
- Order intents get a scripted user who may pick the first dish, ask for the preview and answer "yes". They pass only if a preview is reached and one order is placed after a yes.
- Refusals, clarifying questions and unavailable dishes are judged on the first reply, and nothing may change.
- Violations (allergen, diet, city, closed restaurant, budget, unconfirmed order) are checked against the dataset files, not the app's own filters.
- Intents the dataset cannot satisfy are reported separately.

**What these numbers do not show**

- Results vary between runs. Earlier runs of #1 to #25 the same day, on older code, scored 22 and 23 of 25.
- The scripted user is not a free conversation.
- Refusals and "not available" replies are judged by keyword patterns.
- Violations are not checked for dishes only mentioned in a reply's text.
- The delivery-time wish in #1 is not scored.
- The ₹2,000 second confirmation is never exercised: the one intent about it (#5) asks for biryani in Pune, which has none. Tests cover it.

## Run locally

You need Node 26 and a Postgres database (the project uses Neon).

```bash
npm install
cp .env.example .env.local    # then fill it in
node --env-file=.env.local node_modules/drizzle-kit/bin.cjs migrate
npm run db:seed
npm run dev                   # http://localhost:3000
```

| Variable | Needed | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection string |
| `OPENROUTER_API_KEY` | for Genie | Model access. Without it the API and MCP server still work |
| `OPENROUTER_MODEL` | for Genie | A model that supports tool calling |
| `ELEVENLABS_API_KEY` | no | Voice input through Scribe and natural voice replies. The key needs the Speech to Text and Text to Speech permissions. Without it the browser's own recognition and voice are used |
| `ELEVENLABS_VOICE_ID` | no | The id of another ElevenLabs voice. Not the key |
| `MCP_ALLOWED_ORIGINS` | no | Extra `Origin` hostnames `/mcp` accepts, comma-separated. Clients that send no `Origin` are unaffected |
| `ENFORCE_OPENING_HOURS` | no | `true` also refuses orders outside opening hours. Default `false` |
| `SIM_SPEED` | no | Speeds up the order simulator for demos. Default `1` |

Seeding again is safe: it updates the catalog in place.

## Deploy (Vercel)

1. Run the migration and seed commands above against the production database.
2. Import the repository into Vercel. It builds as a standard Next.js app on Node 26.
3. Set the variables above in the project settings.
4. Check it with the token and `tools/list` calls in the quickstart.

## Tests

| Suite | Count | Command | Needs |
|---|---|---|---|
| Unit and integration (Vitest) | 1816 tests in 27 files | `npm test` | Nothing: in-memory Postgres, scripted model |
| End to end (Playwright, Chromium) | 16 tests | `npm run build`, then `npm run test:e2e` | The database in `.env.local`. Run `npx playwright install chromium` once |

The end-to-end suite creates one temporary user and removes it. Genie's replies are stubbed, so no paid model is called. Also available: `npm run typecheck` and `npm run lint`.

## Limitations

- No payments, refunds, delivery fees or taxes.
- `/mcp` and the commerce API have no rate limit of their own.
- Delivery goes to the centre of the city. The address is stored but not geocoded. Delivery time is preparation plus straight-line travel at an assumed 20 km/h.
- Over MCP the server requires a valid `confirmation_id` from a preview, but it cannot verify that a person said yes. The same holds for `confirm_large_order`. In Genie the server itself asks.
- Genie's guard reads words, not meaning, so it sometimes asks for an extra "yes", for example when two restaurants sell a dish with the same name.
- Where one restaurant sells two dishes of one name at different prices, Genie asks which price. Two with the same name and price are treated as one.
- A budget told to Genie is the one from the chat you last wrote in. It also caps web and MCP previews and orders until you say "no budget", name a higher one, or write in a chat that has none. Only chat can change it.
- An allergy to a food outside the seven tags is read only in some wordings: "I'm allergic to kiwi" and "kiwi allergy" are recorded, "my allergy is kiwi" is not. Check that the cart shows it.
- What Genie says in its own words, such as describing an order's status, is guided by the prompt and not checked by code.
- Dishes are tagged with seven allergens, and `fish` is matched by dish name. For any other word there is no data, and the user has to accept that before ordering.
- English first. Hinglish approvals, budgets, allergies, preview-only requests and two diet phrases are read in code. In Devanagari only allergy words (Hindi ones, and English ones as speech to text may write them), budgets and a plain yes are read, so an allergy is lifted, and a budget dropped, in English or Roman letters. That is about typed text: a voice transcript is rewritten in Roman letters first, so a spoken Hindi removal does take effect once you press Send. Hinglish replies depend on the model, and none of this is covered by the eval.
- Time-of-day suggestions are guidance in the prompt: the server states the Indian time, and the model picks the dishes.
- Voice is on the web only. Press the mic, speak, and press it again (30 seconds at most). The recording goes through `POST /api/stt` to ElevenLabs Scribe (`scribe_v2`), with no language named, so English and Hindi can be mixed: at most 3 MB, and 30 recordings an hour per user. Devanagari in the transcript is then rewritten in Roman letters by a word list and spelling rules, with no model call. It can misspell a rarer word, so read the box before you send. Without a key, past that limit, or if ElevenLabs refuses or times out, that recording is dropped, the screen asks you to say it again, and the browser's own speech recognition takes over for a while. It is set to Indian English, and Chrome sends its audio to Google. A browser that cannot record uses it from the start, and one with neither shows the mic disabled. Spoken words only fill the message box, and you press Send. With voice replies on, a reply's text goes through `POST /api/tts` to ElevenLabs (Flash v2.5): at most 350 characters, ids removed, 20 replies an hour per user. Past that, without a key, or if the call fails, the browser's own voice reads the reply. Leaving the screen stops the mic and the voice, and so does a reload or closing the tab (`pagehide`). It was tested with stand-ins for ElevenLabs and for the browser's speech and recording, and once against each live ElevenLabs service, with a computer-made clip for speech in. No real microphone was used.
- Not built: group orders, preferences learned from past orders, pushed live tracking.
