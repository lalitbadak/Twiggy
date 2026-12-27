# Twiggy Genie: working rules

Read [docs/SPEC.md](docs/SPEC.md) before any task. Log each finished sub-step in [docs/CHANGELOG.md](docs/CHANGELOG.md).

## Approval gate

- Get manual approval before every sub-step, file write, command, git commit and git push.
- Never auto-advance. Finish the approved sub-step, report, then stop.
- An approval covers only what it names. A new file or command needs a new approval.

## Changing locked rules

- Locked rules are additive. Change one only when there is a proven defect.
- Do not apply your own suggestions. A change to a locked rule or to docs/SPEC.md goes under "Proposed Additions (Needs Approval)" with:
  - (a) what it is
  - (b) why it helps, with evidence (cited source or exact file finding; label anything unverified)
  - (c) risk or trade-off
- Some items are named in the spec but not defined. Do not invent them. Ask when the step that needs them starts.

## Proactive Suggestions

- You are encouraged to use your own engineering judgment and proactively suggest improvements, edge cases, UX polish, or cleaner designs at any step.
- Always propose them first under a brief "Optional Suggestions" section and wait for manual approval before implementing them.
- Use "Optional Suggestions" for polish and design ideas. Anything that changes a locked rule or the spec goes under "Proposed Additions (Needs Approval)".

## Git safety

- This folder is its own git repository on branch `main`. It sits inside an unrelated outer repository, so run git commands only from within this folder.
- The GitHub repo will be public. Keep secrets and personal data out of it.

## Locked architecture

- One commerce engine in `lib/commerce/`.
- 12 flat MCP tools: the 8 required names, exact, plus optional extensions (names to be defined).
- Stateless Streamable HTTP at `/mcp` with a bearer token per user.
- Genie uses the same tools as MCP, through the shared tool layer.
- Hard Zero-Action Genie guard.
- English is core. Hinglish/Hindi is bonus. Voice is strictly after core.
- Clean 6-route UI with an always-visible Safety Strip: one line where it fits, wrapping on a narrow screen.
- 6-bucket tests, HCS, Vercel/Neon safeguards.

## Writing style

- Concise and direct. No fluff. No em-dashes.
- Ground every claim about the repo in files you inspected.
