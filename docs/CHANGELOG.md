# Changelog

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

No evals run yet.

| Date | Intent | What failed | Cause | Fix |
|---|---|---|---|---|
