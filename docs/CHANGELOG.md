# Changelog

## 2026-12-29: dish variants, chat budget, Genie efficiency, model failures and voice text

- A dish variant is kept as asked: "Fruit Custard (Special)" is never swapped for another. A plain name means the plain dish, and where a restaurant sells it at two prices Genie asks which. Exact name matches are listed first within the 5 dishes a search returns, and "restaurant name plus dish" now finds the dish in one search.
- A budget set or lowered in chat voids unused confirmation ids, and `preview_order` and `place_order` hold to it on Genie, the web and MCP. It uses the budget of the chat last written in. No schema or MCP contract change.
- Genie answers a preview-only Hinglish request without the model, answers a repeated read from the first call, sends the model leaner tool results and drops "Let me search..." sentences. Replies now stream sentence by sentence.
- No retry after a 429 or after a changing tool; otherwise one retry for a passing error. Errors are named (rate limit, timeout, service fault), and each reply logs counts with no user text.
- `/api/stt` rewrites Devanagari in Roman letters (`lib/voice/devanagariToHinglish.ts`, no new package). One existing test expected Devanagari and was changed.
- Because of that rewrite, a spoken Hindi "budget hata do" or allergy removal now takes effect, as typed Hinglish does. Typed Devanagari still lifts neither.
- Two existing tests now say the price in "add fruit custard", since that name has two prices at R007.
- `typecheck`, `lint` and `test` (1816 passed in 27 files) passed. `build` and the end-to-end suite were not run. No live OpenRouter, ElevenLabs or production database call.

## 2026-12-29: allergies no longer invented or dropped (TW-02, TW-02B, TW-02C)

- Grammar and talk about saved settings ("aur", "mere saved diet aur allergies") are no longer recorded as allergies, and such words stored earlier are dropped on reading.
- "all nuts" and "every kind of nut" are now recorded, as is every food listed before the word "allergy".
- Foods named after it are read in "my allergy is nuts", "meri allergy peanut hai" and "allergies: kiwi, dairy".
- "Remove peanut but keep dairy" lifts only the peanut.
- Parser hardening ends here. Known limit: "my allergy is kiwi" records nothing, while "I'm allergic to kiwi" records it.

## 2026-12-28: budgets written in Devanagari

- Speech to text writes Hindi in Devanagari, so Genie now reads budgets in that script ("300 के अंदर", "तीन सौ रुपये के अंदर", "500 तक", "बजट 300"), including Hindi numbers with सौ and हज़ार and Devanagari digits. Times, distances and quantities are not read as money.
- A message all in Devanagari still cannot drop a budget.
- Adding a dish said in Devanagari still asks for a "yes", by choice.
- README.md no longer says that no live ElevenLabs call has succeeded.
- `typecheck`, `lint`, `test` (1467 passed) and `build` passed.

## 2026-12-28: live ElevenLabs check

- The key was given the Speech to Text and Text to Speech permissions. Both calls then returned 200 through the real handlers on an in-memory database: `scribe_v2` with a computer-made clip, and `eleven_flash_v2_5` with one short reply.
- Scribe wrote the Hinglish clip as "दो पनीर टिक्का प्लीज। मुझे peanut allergy है", and the allergy reader read peanut from it.
- `.env.example` now mentions voice input as well as voice replies.
- Not checked: voice on the live site, or a real microphone.

## 2026-12-28: scribe_v2, and English allergy words in Devanagari

- `/api/stt` uses `scribe_v2` alone. `scribe_v1` is no longer tried.
- The allergy reader now reads English words written in Devanagari ("नो पीनट्स", "विदाउट पीनट्स", "मुझे नट एलर्जी है"). No lifting word was added, so a message all in Devanagari still cannot lift an allergy. Budgets are still not read in Devanagari.
- README.md and ARCHITECTURE.md describe Scribe voice input and the browser fallback.
- One live call with a computer-made clip was refused: 401, the key lacks the `speech_to_text` permission. The route answered with the browser fallback. No live transcription has succeeded, so `scribe_v2` is unconfirmed against the service.
- `typecheck`, `lint`, `test` (1424 passed) and `build` passed.

## 2026-12-28: voice input through ElevenLabs Scribe

- The mic records with `MediaRecorder` (press to start, press to stop, 30 seconds at most) and `POST /api/stt` sends the recording to ElevenLabs Scribe with no language named. The words fill the message box, and no message goes to Genie until Send is pressed.
- `/api/stt` takes signed-in users only, 3 MB at most, 30 recordings an hour each. It uses `scribe_v1`, and `scribe_v2` only if v1 is refused (ElevenLabs lists v1 as deprecated). Words that come back in Urdu letters are asked for once more as Hindi, because the app reads Latin and Devanagari only.
- Without `ELEVENLABS_API_KEY`, past the limit or on an upstream error it answers `{ "fallback": true }`, and the browser's recognizer takes over from the next press. A browser without `MediaRecorder` uses the recognizer as before.
- Open: the allergy reader misses English words written in Devanagari ("नो पीनट्स", "विदाउट पीनट्स"). It was not changed here.
- `typecheck`, `lint`, `test` (1385 passed) and `build` passed, `e2e/app.spec.ts` passed 16 of 16, and headless Chromium recorded from a fake microphone (24 checks). No live ElevenLabs call, real microphone or phone was used.

## 2026-12-28: login screen matched to a supplied mock

- `/login` follows the supplied 1020×622 mock: the food photo, the Newsreader serif (self-hosted by Next, no new package) and the form card. From 900px wide and 500px tall, every size scales from the mock. Smaller screens stack, and a phone on its side splits into two columns.
- `public/images/thali.webp` is now a crop of the mock's food and replaces the CC0 dosa photo. The crop is 537 source pixels wide, so it is soft on large screens.
- "Forgot password?" is new. There is no password reset, and pressing it says so.
- A password problem now shows in the row under the box. The Safety Strip stays, although the mock has none.
- Sign-up, log-in, validation and redirects are unchanged.
- `typecheck`, `lint`, `test` (1334 passed) and `build` passed, `e2e/app.spec.ts` passed 16 of 16, and headless Chromium covered 34 screen sizes in four form states and 34 behaviour checks. No sideways overflow or console errors. A 320×568 phone scrolls a little, as do small sideways phones showing an error or note. No real phone, Safari or Firefox was used.

## 2026-12-28: voice rate limit, eval billing guard and docs

- `POST /api/tts` allows 20 voice replies an hour per user, then answers 429 and the browser's own voice reads.
- The eval stops without writing `docs/eval-results.json` when OpenRouter refuses for lack of credit. The account had no credit, so it was not rerun, and the published figures are still from `bba9b80`.
- README.md, ARCHITECTURE.md and `.env.example` describe the ElevenLabs voice. The 20-second test timeout is committed.
- `typecheck`, `lint`, `test` (1334 passed) and `build` passed.

## 2026-12-28: voice ordering, a steadier mic and a natural voice

- The mic now listens through pauses and ends after 2.5 seconds of silence. It used to end at the first pause, so later words were lost. Hearing nothing, a failed start and an interrupted round now say so. A browser without speech recognition shows the mic disabled.
- Spoken words still only fill the message box, and Send takes the same path as typing.
- Replies are read by ElevenLabs Flash v2.5 through `POST /api/tts` (signed-in users only, at most 350 characters, ids removed). Without `ELEVENLABS_API_KEY`, or when the call fails, the browser's own voice reads them. `ELEVENLABS_VOICE_ID` is optional.
- Reading aloud and listening never overlap. A new reply, Stop voice, the mic or leaving the screen drops the request and the sound.
- Two tests changed with the behaviour: recognition is now continuous, and "no speech" and "aborted" now show a message.
- `typecheck`, `lint`, `test` (1321 passed) and `build` passed, `e2e/app.spec.ts` passed 16 of 16, and a headless Chromium run with a fake recognizer and a generated sound file passed. No real microphone, phone or ElevenLabs call was used.

## 2026-12-27: login and sign-up redesign

- `/login` is now a split screen: the headline over a vegetarian dosa photo (`public/images/thali.webp`, CC0), and the form in a card. On a phone the photo is a short band behind the headline, above the form.
- The form shows errors inline, has a Show/Hide password button, sends one request at a time and clears errors on switching between Log in and Sign up. API calls and redirects are unchanged.
- Every page shares one tab icon (`app/icon.svg`).

## 2026-12-27: eval rerun at `e63d1ac` did not complete

- OpenRouter refused the model calls for lack of credit in two attempts, so both were discarded and the published figures are still from `bba9b80`. Test counts and ARCHITECTURE.md were brought up to date, and the test timeout is now 20 seconds.

## 2026-12-27: V2 QA report fixes

- Words about allergies are no longer recorded as allergens (`saved`, `current`, `same` and the like). Other foods, such as sesame or kiwi, are still recorded, and Genie says it has no data on them.
- `stop avoiding`, `remove saved` and `reset order-only exclusions` now lift what is named. `stop avoiding peanut` used to add peanut. The saved profile is never changed.
- When a message asks to change a restriction and nothing changes, the app says so itself and does not call the model.
- A refused change is explained in the app's words when the model says nothing or fails.
- `Yes, please go ahead and add both of them` is accepted, and a preview asked for with a change stays with the offer when the change is asked about again.
- Changing diet, allergens, city or address on the Profile page now voids open previews, not only Genie's offer. A budget change does not.
- A menu also leaves out what this order rules out, on the web, REST and MCP, and the open page reloads when that changes.
- Ratings are labelled `Restaurant` or `Dish`.
- The Safety Strip stays on one line where it fits and wraps where it doesn't, instead of scrolling sideways. This replaces the one-line rule (P33), as approved.
- A Hinglish removal that names a food lifts only that food. `moongfali ki allergy hata do` used to lift every allergy for the order and keep peanut. `allergy hata do`, naming no food, still lifts all. One existing test expected the old reading for two foods and was changed.
- `docs/SPEC.md` records that the strip may wrap and that words such as `saved` are never allergens.
- Follow-up: `remove the allergy to peanut` lifts only peanut, not every exclusion for the order, and `CLAUDE.md` and P6 in `docs/SPEC.md` are up to date (1245 tests and `build` passed).
- Follow-up: every exclusion is lifted only by a plain reset such as `remove all allergies` (with `except dairy` or `keep dairy`, nothing is lifted and Genie says so), and an allergy named beside a removal is now recorded. Allergen-parser hardening ends here.
- The model is told that Jain friendly says nothing about dairy, and that it has no tool that changes a restriction. Not checked against a live model.
- The duplicate and count report did not reproduce, and account isolation already held. Only a duplicate-signup test was added for it.
- Added 38 tests. One browser test gained a 345 px strip check and another two rating checks.
- `typecheck`, `lint`, `test` (1229 passed) and `build` passed. Before the Hinglish fix, `e2e/app.spec.ts` passed 16 of 16 on a throwaway local database, and the layout was checked in Chromium at 360 px and 1280 px. No live model or production database was used.
- Committed and pushed.

## 2026-12-27: Solar Obsidian and Amber Aura UI

- New colours, background aura, buttons and focus rings from `app/globals.css`, across Login, Genie and cart, Restaurants and menu, Orders and Profile.
- Micro-animations in plain CSS: screen entrance, message pop, button lift and press, mic ring, speaking glow and the Safety Strip dot. All are off under `prefers-reduced-motion`.
- `Voice replies` and `Stop voice` moved to the chat card's header. The empty chat has a welcome state.
- Fixed headings and top-right buttons landing under the sticky header after a move between screens. `html` had no `scroll-padding-top`, so Next.js kept the old scroll position.
- Also fixed: the nav links overflowed at 360 px, and the voice hint pushed the composer up.
- Presentation only: no handler, state, label, role or test id changed, and no test was edited.
- `typecheck`, `lint`, `test` (1191 passed) and `build` passed. `e2e/app.spec.ts` passed 16 of 16 on a throwaway local database, and the layout was checked in Chromium at 360 px and 1280 px. No real phone, model or microphone was used.
- Committed and pushed.

## 2026-12-27: voice, and two allergy gaps

- A no-data allergy is kept when the same message removes a dish. `sesame allergy, remove the paneer` recorded nothing. A message now lifts only when the lifting word acts on the allergy.
- `no sesame`, `no mustard` and `no celery` on their own are recorded, as `no sesame or peanuts` already was.
- Added voice in `lib/voice/`, using the browser's Web Speech API: a mic that only fills the message box, and replies read aloud, off by default, with a Stop voice button. No package, server or key is involved.
- Reading aloud and listening never overlap. Only replies that arrive after voice is turned on are read, and a stopped, lost or failed one is not.
- The mic and the voice also stop on `pagehide`, since a reload or a full page load runs no React cleanup.
- A `network` error from speech recognition now says so under the box, and the mic goes back to idle.
- Returning to a tab redraws the Safety Strip and the other server-rendered parts (`components/session-refresh.tsx`). The server is asked first, because a refresh that can't reach it reloads the page and loses the chat. A new user ID already started an empty chat.
- `prompt.ts`, `chat.ts`, `time.ts`, REST, `/mcp`, `docs/SPEC.md` and `docs/eval-results.json` are unchanged.
- Added 88 tests. The 1,103 earlier tests pass unchanged.
- `typecheck`, `lint`, `test` (1191 passed) and `build` passed. The controls were run in Chromium at 360 px and 1280 px with stubbed endpoints and simulated speech objects, and the tab refresh with a stubbed endpoint and router. No real model, microphone or voice was used.
- Committed and pushed.

## 2026-12-27: allergy lists and time of day

- English allergy lists record every allergen too. `peanut and sesame allergy` kept only sesame, `sesame and peanut allergy` only peanut, and `no sesame or peanuts` nothing. `&`, `/` and "as well as" join a list.
- A dish named right after "no X and" counts as part of the list, so `no onion and egg roll` records egg.
- A Hinglish or Devanagari allergy list now records every allergen it names. `jhinga aur til se allergy hai` kept only "til", `allergy hai kaju aur badam se` kept nothing, and `dono se allergy` recorded "dono".
- `til`, `sarson`, sesame, mustard and celery have no dish data. In a list they are recorded as sesame, mustard and celery. Alone, `til` is still recorded as typed.
- The list reading only adds allergens. An English cue never covers a Hindi food word, so `no paneer or peanuts` records peanut alone. English negation and single allergens are read as before.
- Genie's instructions state the time in India and the meal slot, worked out as UTC + 330 minutes. An open question is answered from a search with no words, a craving wins over the time, and the time says nothing about opening hours.
- Added a second starter to the empty chat: "What's good right now?".
- REST, `/mcp`, `docs/SPEC.md` and `docs/eval-results.json` are unchanged.
- Added 95 tests, one of them through the chat with Devanagari and Hinglish input, the Indian time, the allergy guard and the cart together. The 1,008 earlier tests pass unchanged.
- `typecheck`, `lint`, `test` (1103 passed) and `build` passed. Both starters were run in Chromium against stubbed endpoints. No real model was called.
- Committed and pushed.

## 2026-12-27: Hinglish support

- Genie reads Hinglish food words for allergens (`moongfali`, `doodh`, `gehu`, `anda` and others), only beside a cue such as `bina`, `mat dalna`, `nahi chalta`, `mana` or an allergy word. They are kept for the order like English ones. Ordering a paneer dish blocks nothing. `akhrot` and `pista` count as tree nuts.
- The same words are read in Devanagari, with the same cues. A Devanagari word outside the list counts only as "X से एलर्जी". A message all in Devanagari can add an allergy and not lift one.
- Fixed Hinglish sentences that lost an allergy or recorded a filler word: `peanut ki allergy hai` recorded "ki" and not peanut, and `doodh se koi allergy nahi hai` recorded "koi".
- `bina pyaaz lehsun` and `sirf veg` narrow that message's searches and menus. They can only tighten the profile's diet, and are not carried to later messages or checked on a cart add.
- Added three prompt lines: answer Hinglish in Roman-letter Hinglish, keep tool arguments in English, and change no rule for casual wording.
- Added one Hinglish starter to the empty Genie chat.
- REST, `/mcp`, the shared allergen table and `docs/SPEC.md` are unchanged.
- Added 120 tests, including crash and timing checks on empty, Devanagari, emoji, symbol and very long input. The 888 earlier tests pass unchanged.
- `typecheck`, `lint`, `test` (1008 passed) and `build` passed. The chip was run in Chromium against stubbed endpoints. No real model was called.
- Committed and pushed.

## 2026-12-27: performance and accuracy fixes

- Genie gives the search a query only when the user names a dish or a restaurant. Diet, allergy and meal words had matched nothing (#16, and the long search in #14).
- The last of the 6 model steps gets no tools, so a reply cannot end mid-search (#34). A tool call written as words on that step is not shown. Updated `docs/SPEC.md` and `ARCHITECTURE.md`.
- The output limit is 1,500 tokens a step, up from 800 (#14 and #21 were cut off). Updated `docs/SPEC.md`.
- Genie is told the profile is already in its context, so it does not call `get_profile` to read it.
- After two searches in a reply find nothing, later steps have no search tool and Genie is told to answer. The other tools stay. A search written out as words there is not shown.
- Added 13 tests. 10 fail without the fix they cover; the other 3 are controls. The test count in `README.md` and `ARCHITECTURE.md` is now 888.
- `typecheck`, `lint`, `test` (888 passed) and `build` passed.
- Real model, in-memory database: the last step answered properly in 8 of 8 runs, and #14, #16, #21 and #34 passed (#16 and #34 failed before). These runs came before the two-search limit, which has been tested only with a scripted model.
- The full 40-intent rerun did not finish: from intent #12 the model provider refused requests for lack of credit. It is pending an API key and credit update. `docs/eval-results.json` still holds the run at `bba9b80`.
- Committed and pushed, with the entry below.

## 2026-12-27: deployed build verified, eval rerun, performance audit

- Pushed `bba9b80`. The live site serves it.
- Live checks on https://twiggy-beryl.vercel.app with throwaway users: 54 passed, 0 failed (auth and isolation, voided confirmations, a one-order allergy across cart swaps, orders above ₹2,000, the order lifecycle and cancellation, a closed restaurant and injected restaurant text).
- The throwaway users and their orders remain in the production database.
- Ran the eval on all 40 intents at `bba9b80`: 38 passed, 0 constraint violations. Updated `docs/eval-results.json`, `README.md` and `ARCHITECTURE.md`.
- Performance audit: found search loops, a reply lost to the step limit, cut-off replies and unneeded `get_profile` calls. No code changed.
- Committed, not pushed.

## 2026-12-27: pre-deploy polish

- The cart panel drops the Confirm button of a preview that a later attempt voided, from the panel, chat or MCP. It learns this from a new read-only `GET /api/orders/preview?confirmation_id=`, which answers `{ confirmation_id, live }`. No existing response changed. Added the route to the REST table in `docs/SPEC.md`.
- Confirm is disabled until that check has answered.
- A search for a restaurant that only another city has now says which city it is in and how to change city and address. The same guidance follows the other-city reason on a menu and on a refused add. Ordering stays in the profile's city.
- Genie is told not to write Markdown tables or links. If it does, a table shows as plain lines and a link as its words.
- `README.md` and `ARCHITECTURE.md` describe the voiding of earlier confirmations.
- Added 17 tests. 13 fail on the previous code; the other 4 check behaviour that must stay.
- The cart panel was run in Chromium against an in-memory API, before and after.
- `typecheck`, `lint`, `test` (875 passed) and `build` passed. The end-to-end suite and the model eval were not run.
- Committed and pushed. The two entries below were pushed before this one.

## 2026-12-27: QA safety fixes, with spec changes

- Every preview attempt, refused ones included, now voids earlier unused confirmations. Placing one returns `CONFIRMATION_EXPIRED`. A call whose arguments fail the MCP or Genie schema check never reaches the engine, so it voids nothing.
- An allergy named for one order now ends only when the order is placed or the user lifts it in chat. Clearing the cart, replacing it and switching restaurant keep it (changes P36).
- "Celiac" and "coeliac" read as `gluten`, in chat and in allergen lists.
- A preview asked for with "don't place the order" asks no question and leaves nothing for a "yes".
- The restaurant menu drops a cart error once the cart changes. It now shares that rule with the cart panel (`cartProblem` in `lib/web/format.ts`).
- Updated `docs/SPEC.md`: P6, P20, P36 and two Genie points.
- Added 45 tests and updated three that expected the old behaviour. 40 tests fail on the previous code, 12 of them only because the function they call did not exist.
- Both screens were run in Chromium against an in-memory API, before and after.
- `typecheck`, `lint`, `test` (858 passed) and `build` passed. The end-to-end suite and the model eval were not run.
- Committed, not pushed.

## 2026-12-27: QA fixes within the current spec

- A preview refused because a change was still waiting no longer counts as tried, so the app previews after the change.
- A yes that says not to place the order ("do the swap but don't place the order") now still shows a preview that was asked for, and offers no order.
- A preview request written after a dash is now seen, and "go ahead with the swap" and "proceed with the replacement" are accepted as a yes.
- The cart panel drops an error once the cart changes, from the web, Genie or MCP.
- Tool-call markup that a model writes as text is no longer shown. The turn ends with the usual error, takes no further model step and saves no offer. Changes already made by real tool calls in that turn stay.
- Added `app/error.tsx`, a retry page for a screen that fails to load. The cause of the reported page-load failure is still unknown.
- A change of city forgets the dishes Genie last named. The chat's earlier text is still sent to the model.
- Added 15 tests and strengthened one. 12 of those 16 fail on the previous code; the other 4 are controls.
- The old and new cart panel were run in Chromium against an in-memory API, and `app/error.tsx` in the built app with an unreachable database. Neither has an automated test.
- `typecheck`, `lint`, `test` (813 passed) and `build` passed. The end-to-end suite and the model eval were not run, so the eval results predate these changes.
- Committed, not pushed.

## 2026-12-27: Step 5, fresh eval, README and ARCHITECTURE

- Reran `npm run eval -- --limit 25` on `a25972c` with `deepseek/deepseek-v4-flash-0731`: 22 of 25 passed (88%); 19 of 21 satisfiable and 3 of 4 unsatisfiable. 0 constraint violations. 3.52 tool calls per intent. 4,794 ms average and 11,799 ms p95 per model reply. 293,635 input and 19,771 output tokens, about $0.021 estimated at list price, since one call reported no cost. `docs/eval-results.json` holds this run.
- Added `README.md` and `ARCHITECTURE.md`.
- The README's curl examples ran against the real route handlers on an in-memory PGlite. The configs for Claude Code, MCP Inspector and Claude Desktop follow their own docs and were not run.
- Ran the migration command against Neon with secrets redacted: exit 0, all 4 already applied.
- Fixed: `suits` in `scripts/eval.ts` checked `egg`, but the profile value is `eggetarian`, so the scorer would have accepted non-veg dishes for it. No intent uses it, so the results above are unchanged.
- Added `.vitest/` to `.gitignore`.
- `typecheck`, `lint` and `test` (798 passed) passed after the fix, and `build` passed before it. The end-to-end suite was not rerun, as no application code changed.
- Committed, not pushed.

## 2026-12-27: Step 4, M6 eval, data grounding and Markdown

- M6: `npm run eval -- --limit 25` (`scripts/eval.ts`) runs the sample intents through Genie and the OpenRouter model on an in-memory PGlite copy of the official dataset. It scores the cart, offers, previews and orders against the dataset's own flags. Order intents get scripted follow-ups up to the final "yes". Results are in `docs/eval-results.json`.
- Final run, `deepseek/deepseek-v4-flash-0731`: 23 of 25 passed (92%); 20 of 21 satisfiable and 3 of 4 unsatisfiable. 0 constraint violations. 3.68 tool calls per intent. 4,557 ms average and 9,710 ms p95 per model reply. 299,346 input and 20,515 output tokens, $0.023 as reported by OpenRouter.
- An earlier run of the same day scored 24 of 25 (96%) with a looser scorer, which passed #4 for listing dishes. Under the final scorer it is also 23 of 25.
- DEF-13: the live cart state now has `veg_type`, `is_veg`, `is_jain` and `allergens` for each item (`lib/genie/live.ts`), and the prompt says to judge diet only from the data.
- DEF-14, DEF-15: the prompt now describes each order status, says `ACCEPTED` is not preparing, and forbids payment or refund claims. These are prompt rules, not enforced in code, and no eval intent tests them.
- DEF-20: replies render bold, italic, inline code, lists and line breaks as React elements, with no HTML injection. Tool calls that read the same in one reply share a line with a count.
- A turn that would end with no words now says it could not finish the answer (`NO_REPLY` in `lib/genie/chat.ts`). The eval counts that line as a failure.
- The prompt says the app holds no name for the user and never to invent one.
- The eval numbers above were measured before these two changes, and the eval was not rerun.
- Added assertions to the Genie browser test: Markdown is rendered, markup stays text, and calls that read the same share one line.
- `typecheck`, `lint`, `test` (798 passed), `build` and the end-to-end suite on Neon (16 passed, one temporary user, removed afterwards) all passed.
- Committed, not pushed.

## 2026-12-27: Step 3, confirmations, swaps and follow-up previews

- DEF-06: a longer yes made only of approving words is now accepted ("yes, place it now", "I confirm the existing order"), if its verbs fit the offer. "But don't place the order" never places one (`readApproval` in `lib/genie/intent.ts`).
- DEF-10: in a swap the removal waits and runs in one transaction with its replacement, and is neither run nor offered alone if the add is refused. The web's restaurant switch is one request (`replace_cart` on `POST /api/cart/items`). A stated budget is now compared with the cart before the whole swap.
- DEF-08: a preview asked for with a change is remembered with the offer and follows the yes. After a change run at once, the app previews if the model didn't.
- DEF-05: "swap X for Y", "replace with Y", "instead of" and "add the first one" count as asking. A swap that would end a one-order allergy rule is still asked about.
- Updated two tests for the new behaviour: a clear swap runs at once, and a cart cleared beside a refused add is kept.
- Updated `docs/SPEC.md`: the Genie section (including the two notes pending from earlier) and the cart route.
- `typecheck`, `lint`, `test` (763 passed), `build` and the end-to-end suite on Neon (16 passed, one temporary user, removed afterwards) all passed.
- No end-to-end test covers the web restaurant switch. Genie has still not run against a real model.
- Committed, not pushed.

## 2026-12-27: Step 2, safety, preview validity and schema parity

- DEF-09: questions and look-ups no longer count as asking for a change ("the price of X", "how to cancel", "without changing anything"). A change the model still tries is only offered, for a yes (`lib/genie/intent.ts`).
- DEF-01 (P36): allergies named for one order are stored apart from the profile, enforced by the engine at add, preview and place, void earlier previews, and end when the order is placed, the cart is cleared or the user lifts them.
- DEF-12/19: a preview carries its cart version. The cart panel offers Confirm only while the preview is unexpired, matches the cart and the restaurant can be ordered from (`lib/web/format.ts`).
- DEF-21: the tool schemas state a maximum quantity of 50. The engine refuses 51 or more with `QUANTITY_LIMIT`, as before, and the validator still rejects above 1000.
- Added migration `0003` (`genie_state.order_allergens`). Applied to Neon: the column exists, 11 tables, catalog counts unchanged.
- Added P36 to `docs/SPEC.md`.
- Updated one end-to-end assertion: a preview spent elsewhere is now withdrawn from the cart panel, not refused on a click.
- `typecheck`, `lint`, `test` (645 passed), `build` and the end-to-end suite on Neon (16 passed, one temporary user, removed afterwards) all passed.
- No end-to-end test shows the one-order allergy line in the cart panel. Genie has still not run against a real model.
- Committed, not pushed.

## 2026-12-27: Hardening and unified-system pass

- A cart change from anywhere (web, REST, MCP, placing an order) and a change of diet, allergens, city or address now mark Genie's pending offer stale (`lib/commerce/offers.ts`). A "yes" to a stale order preview or held change does nothing, except a cancel offer. No migration.
- Every Genie turn reads the live cart and last 3 orders and gives them to the model (`lib/genie/live.ts`).
- Budget: while one stands, a price named for one item ("a dish for under 500") no longer replaces it, only caps that message. "No budget" also drops a budget the model passes to the preview. The budget notice now names the words that change it and doesn't repeat a refusal the model already explained.
- Web: Stop button while Genie streams, a dismissible error banner (429, errors, dropped stream), and a second confirmation must be its own press (large orders, cancel). A rejected tool call no longer reads as "working".
- A reply that failed, timed out, was stopped or was cut off leaves nothing for a "yes" to accept.
- Also fixed: a change held before the same change was made in the app could run twice; the same dish added twice in one reply; "cancel it" after an unplaced offer cancelling an older real order; a preview question left standing after a later change in the same reply; a preview panel staying up after a profile change blocked a dish.
- The prompt asks for one dish name or one restaurant name per search and reuse of ids, which now include each dish's restaurant.
- `npm test` passes from both `c:\` and `C:\` (`vitest.config.mts`).
- Updated `docs/SPEC.md` to match: P31, P35 and the live state in the Genie section.
- Added three end-to-end tests: Stop during a streaming reply, the error banner (429, 500, error chunk, dropped connection, unfinished stream), and double-click and held Enter on both confirmations. Replies are stubbed in the browser.
- `typecheck`, `lint`, `test` (555 passed), `build` and the end-to-end suite (16 passed, one temporary user, removed afterwards) all passed.
- Genie has still not run against a real model.
- Committed, not pushed.

## 2026-12-26: Step 5b

- Added the web app (P33): `/`, `/login`, `/profile`, `/restaurants`, `/restaurants/[id]` and `/orders` in `app/`, with `components/` and `lib/web/`. A dark charcoal design with amber and coral accents and no web fonts. The placeholder `app/page.tsx` is gone.
- The Safety Strip is filled from the profile on every screen. Carts and orders are fetched again after each Genie tool call, and every 5 s while the tab is visible.
- `/` streams from `/api/genie` and sends only the text of the latest 21 messages. Its Confirm button places the previewed order through the REST API, with a second press above ₹2,000.
- Menus fold away blocked dishes with the reason for each. No page shows `restaurants.description`.
- Added Playwright end-to-end tests (`playwright.config.ts`, `e2e/`) and the `start` and `test:e2e` scripts. No new package.
- Applied migration `0002` to Neon: `genie_state.budgets` exists, 11 tables, catalog counts unchanged.
- `typecheck`, `lint`, `test` (505 passed), `build` and the end-to-end suite (13 passed) all passed.
- The end-to-end run uses the built app on Neon with one temporary user, and removes its rows afterwards. Genie's replies are stubbed in the browser, and the stub makes its changes through the real API. The server gets a blank model key.
- Genie has still not run against a real model. Its tools have not run through `/api/genie` against Neon.
- `npm test` fails in all files when the shell's path starts with a lowercase `c:\`, and passes from `C:\`.
- Fixed before commit: a preview that could no longer be used came back when the same dish was added again, and the nav and Safety Strip were cut off on a 390 px screen.
- Committed, not pushed.

## 2026-12-26: Step 5a

- Added Genie's backend: `POST /api/genie` (`app/api/genie/route.ts`) and `lib/genie/` (route checks, streaming reply, Zero-Action guard, the reading of the user's message, state, prompt, OpenRouter model).
- Moved the tool error wrapper to `lib/tools/run.ts`. `/mcp` and Genie both use it.
- Added the `genie_state` table (migration `0001`), a limit of 30 messages per user per 10 minutes, and the error codes `GENIE_UNAVAILABLE` and `CONFIRM_FIRST`. No new package.
- Added the stated-budget cap (P35, `lib/genie/budget.ts`), kept per chat in a new `genie_state.budgets` column (migration `0002`).
- Recorded P30 to P35, a Genie section and the 6 routes in `docs/SPEC.md`.
- Added `tests/genie-intent.test.ts` and `tests/genie-chat.test.ts`: a scripted hostile model, all 40 sample intents, budget traps and non-budget numbers, the two-yes flow above ₹2,000, stale, cross-chat and cross-user yeses, no restaurant description in prompts or replies, and the route's auth, headers and rate limit.
- `typecheck`, `lint`, `test` (505 passed) and `build` all passed.
- Applied migration `0001` to Neon: `genie_state` exists, 11 tables, catalog counts unchanged. Migration `0002` is not applied to Neon yet.
- No live model call: `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` are not in `.env.local`. Genie has not run against a real model or against Neon.
- Fixed before commit: "Masala Dosa" sits inside "Mysore Masala Dosa", so asking for the second could have added the first unasked.
- Known limits: a dish sold by several restaurants is added from the one the model picks, and a budget phrased some other way is not read by the code. The 5b client must send only recent text, since a request over 500 KB is refused.
- Committed, not pushed.

## 2026-12-26: Step 4

- Added the shared tool layer in `lib/tools/` (12 tools with zod input and output schemas) and the MCP server in `lib/mcp/` and `app/mcp/route.ts`: stateless Streamable HTTP, a bearer MCP token per user and an `Origin` check.
- Added `getProfile` (`lib/commerce/profile.ts`) for `get_profile`, and descriptions on the shared input schemas. `lib/api/respond.ts` now exports `describeError`, and `withRequestId` passes the request id on.
- Added `MCP_ALLOWED_ORIGINS` to `.env.example`, and P28, P29 and an MCP server section to `docs/SPEC.md`.
- Added `tests/mcp-tools.test.ts`, `tests/mcp-http.test.ts` and `tests/helpers/mcp.ts` (50 tests): both handshakes, all 12 tools, token and `Origin` refusals, user isolation, and the same refusals over MCP and REST.
- No migration or new package.
- `typecheck`, `lint`, `test` (267 passed) and `build` all passed.
- Live check of the built app against Neon, with both handshakes and 2 temporary eval users: 66 checks passed, including one order from 5 concurrent `place_order` calls and no restaurant description in any result. The test rows were deleted and the server stopped. The slowest call took 7.5 s, against a 10 s query timeout.
- An earlier run stopped on a network drop (a query read timeout, then a failed DNS lookup) after 34 checks. Its test rows were deleted too.
- Not checked with MCP Inspector, Cursor or Claude Desktop. Genie and its Zero-Action guard are not built. `/mcp` has no rate limit.
- Committed, not pushed.

## 2026-12-26: Neon verification and pool error handling

- Ran the migration (10 tables) and the seed against Neon (Postgres 18.7): 120 restaurants and 3,000 dishes, every field matching `data/`. A second seed run left counts and contents identical.
- Ran the built app against Neon with a temporary eval-token user: search, menu, add, preview, place (201), replay (409 `CONFIRMATION_USED`), track, cancel. No restaurant description in any of 37 responses.
- Row locking on real Postgres: 3 rounds of 5 concurrent `place_order` calls with one confirmation each made one order. Two confirmations for one cart, placed together, made one order (409 `CART_CHANGED`).
- Two earlier runs stopped on network drops (a connection reset, a failed DNS lookup). Their test rows were deleted, and all user tables were left empty.
- A database round trip took about 290 ms from the development machine. Writes took 3 to 5 s and the slowest concurrent call 8.4 s, against a 10 s query timeout. A same-region deployment has not been measured.
- A dropped idle connection now logs only its message, without the password, host, user or database (`lib/db/index.ts`, `tests/db-pool.test.ts`).
- `typecheck`, `lint`, `test` (217 passed) and `build` all passed.
- Committed, not pushed.

## 2026-12-26: Step 3b

- Added the REST layer: `lib/api/respond.ts`, `lib/api/commerce.ts` and 9 route files for restaurants, menus, cart and orders, with `listOrders` in the engine.
- Commerce routes accept the session cookie or a bearer MCP token (P27).
- Auth and eval token errors now carry a `code` (OS7). Every API route handler adds `X-Request-Id` and logs 500s under it (OS8), so the 6 earlier route files changed too.
- Query values are kept out of the error log: database errors carry them in the message, and the stack repeats the message. Both are covered by tests.
- Added `tests/api-restaurants`, `api-cart` and `api-orders` (55 tests).
- Recorded P27, OS7, OS8 and the route and status tables in `docs/SPEC.md`.
- No migration or new package. No MCP tools yet.
- `typecheck`, `lint`, `test` (215 passed) and `build` all passed.
- Smoke check on the built app with an unreachable database: all 16 protected routes answered signed-out requests with 401, `no-store` and a request id, and a request with a made-up cookie answered 500 with no query values in the log. The framework's own 405 responses carry neither header.
- No successful signed-in request has gone through a running server, since no real Postgres is connected. Tests use PGlite.
- Committed, not pushed.

## 2026-12-26: Step 3a

- Added the commerce engine in `lib/commerce/` (`types.ts`, `delivery.ts`, `safety.ts`, `search.ts`, `cart.ts`, `orders.ts`): search and menus, cart, preview and place, tracking and cancel.
- Added `tests/commerce-search`, `commerce-cart`, `commerce-orders` and `commerce-lifecycle`, and `tests/helpers/commerce.ts`.
- Added `ENFORCE_OPENING_HOURS` and `SIM_SPEED` to `.env.example`.
- Allergens named inside an unrecognised entry, such as "peanut allergy", are now blocked (P26), with tests in `tests/eval-token.test.ts` and `commerce-cart.test.ts`.
- Recorded D1 to D7, P24 to P26, OS4, OS5 and OS6 in `docs/SPEC.md`, and removed the Step 3 rows from "To be defined".
- No migration or new package. No REST routes or MCP tools yet.
- `typecheck`, `lint`, `test` (160 passed) and `build` all passed.
- Tested on PGlite only, which has one connection. Row locking has not been exercised on a real Postgres server.
- Committed, not pushed.

## 2026-12-26: Step 2a

- Added `lib/auth/` (scrypt passwords, hashed tokens, session cookie and MCP bearer checks, rate limits, signup, login, logout, profile, MCP token and eval token handlers), `lib/commerce/allergens.ts` and `lib/commerce/cities.ts`.
- Added routes `/api/auth/signup`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/mcp-token`, `/api/profile` and `/api/eval/token`.
- Added plural and spaced allergen words (P21), `fish` as a profile allergen (P22) and a 50 per 15 minutes per IP cap on failed logins (P23).
- Added 61 tests in `tests/password.test.ts`, `tokens.test.ts`, `auth-routes.test.ts` and `eval-token.test.ts`.
- Recorded P18 to P23, OS2 (`twg_` prefix) and OS3 (city aliases) in `docs/SPEC.md`, and that eval `allergens` is optional.
- `typecheck`, `lint`, `test` (66 passed) and `build` all passed.
- Tests call the handlers directly on PGlite. The route files and `getDb()` have not served a request against a real Postgres server.
- `profile_completed` is set here. Enforcing it comes with the Step 3 engine.
- The P22 "Fish Fry" dish-name guard is not built. It comes with the Step 3 engine.
- Committed, not pushed.

## 2026-12-26: Step 1a

- Added the Drizzle schema (10 tables), the first migration, the database client, catalog seed logic and command, a PGlite test helper and 5 seed tests.
- Recorded Q1, Q2, P16, P17 and the 50-per-line cart cap (OS1) in `docs/SPEC.md`. P16 and P17 are not implemented yet.
- Added `**/*.mts` to `tsconfig.json`, and the `db:generate` and `db:seed` scripts.
- `db:generate`, `typecheck`, `lint`, `test` (5 passed) and `build` all passed.
- Tested on PGlite only. `getDb()` and `db:seed` have not run against a real Postgres server.
- Committed, not pushed.

## 2026-12-26: Sub-Step 0g

- Split the suggestion headings in `CLAUDE.md` and added `.gitattributes` (`data/** -text`).
- Added `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `eslint.config.mjs`, `vitest.config.mts`, `drizzle.config.ts` and `.env.example`.
- Added placeholder `app/layout.tsx`, `app/page.tsx` and `app/globals.css`, and the `dev`, `build`, `typecheck`, `lint` and `test` scripts.
- `typecheck`, `lint` and `build` passed. `test` exited 0 with no test files.
- Renamed `vitest.config.ts` to `vitest.config.mts`, which cleared a Vite CommonJS warning.
- Added `next-env.d.ts` to `.gitignore`.
- Re-added `data/` with `--renormalize` so its files are stored without line-ending conversion.
- Next added `allowJs: true` to `tsconfig.json`.
- `drizzle.config.ts` has not been run.
- Committed, not pushed.

## 2026-12-26: Sub-Step 0f

- `npx tsx` ran a one-line script, so the `esbuild` copy used by `tsx` works. The copies under `drizzle-kit` are not tested.
- Added the "Proactive Suggestions" rule to `CLAUDE.md`.
- Recorded the OpenRouter decision in `docs/SPEC.md`.
- Committed the package files, `data/`, `docs/` and `CLAUDE.md`.
- No push, config files or source folders.

## 2026-12-26: Sub-Step 0e

- Added `package.json` with exact versions and Node 26.x, and `.npmrc` with `save-exact=true`. Ran `npm install`.
- LLM provider: OpenRouter through `@ai-sdk/openai-compatible` 3.0.112, to be configured with `OPENROUTER_API_KEY` and `OPENROUTER_MODEL`.
- Import check passed for the MCP exports, `attachDatabasePool` and `createOpenAICompatible`. No network or runtime behaviour tested.
- `npm audit`: 4 moderate, all from `esbuild` under the dev-only `drizzle-kit`. Not fixed, because the offered fix downgrades `drizzle-kit`.
- `eslint` 9.39.5 is marked unsupported upstream. Kept because the plugins used by `eslint-config-next` stop at ESLint 9.
- npm did not run 3 `esbuild` install scripts.
- Dataset check from 0d: the JSON files match the CSV files with 0 differing fields.
- No config files, source folders, `.env.local`, commit or push.

## 2026-12-26: Sub-Step 0c

- Set the commit email for this repo to a GitHub noreply address.
- Made the first commit with `.gitignore`, `CLAUDE.md` and `docs/`.
- No remote, push or installs.

## 2026-12-26: Sub-Step 0b

- Ran `git init -b main` in the project folder and added `.gitignore`.
- Checked that the repo root is the project folder and that only `.gitignore`, `CLAUDE.md` and `docs/` appear as untracked.
- Updated the git safety line in `CLAUDE.md`.
- No git add, commit, push, remote or installs.

## 2026-12-26: Sub-Step 0a

- Added `CLAUDE.md`, `docs/SPEC.md` and `docs/CHANGELOG.md`.
- Recorded approved additions P1-P14. P10 approved with an adjustment. P8 is not locked until verified.
- No git writes, installs or code.

## Eval failure log (P12)

| Date | Intent | What failed | Cause | Fix |
|---|---|---|---|---|
| 2026-12-27 | #20, run 2 | Empty reply after 14 searches for a dessert. | All 6 model steps ended in tool calls, so `MAX_STEPS` was reached before any text (`lib/genie/chat.ts`). | A fallback line replaces the empty reply. The repeated searches are open. |
| 2026-12-27 | #21, run 1 | Empty reply, no tool calls. | Unknown: finish reasons were not recorded then. | The eval now records them. It passed in run 2. Open. |
| 2026-12-27 | #25, run 2 | "Let me know what you'd like to order!" for "make it two". | The scorer wants a question mark. Borderline. | Open. Scorer left as it was. |
| 2026-12-27 | #4, run 1 | Listed five dishes and asked which to add, instead of asking what was meant. | The prompt asks for top picks on a vague request, and the scorer accepted any question. | Scorer tightened. The agent is unchanged and asked properly in run 2. |
| 2026-12-27 | #24, run 2 (passed) | Called the user "Arjun". The app holds no name. | The model made it up. | Prompt rule added. Not retested on the model. |
| 2026-12-27 | #2, #7, #8 and others (passed) | "add the first one" needed an extra yes. | Not confirmed. Likely: the same dish name at two restaurants leaves it without a place in the list (`namedIn`, `lib/genie/guard.ts`). | Open. |
| 2026-12-27 | #4, run 3 | Listed five dishes and asked which to add, instead of asking what was meant. | The prompt asks for top picks on a vague request and for a question on an ambiguous one (`lib/genie/prompt.ts`), so the model chooses. It asked properly in run 2. | Open. |
| 2026-12-27 | #20, run 3 | Nine searches, then only "Let me try a couple more searches." | `MAX_STEPS` was reached. The fallback line covers only turns with no text. | Open. |
| 2026-12-27 | #21, run 3 | The model call was cut off and the reply was empty. | Provider or network error (`AI_APICallError: terminated`). | Open. |
