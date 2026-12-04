# CLAUDE.md

F1GPT: a Next.js 15 (App Router) RAG chatbot. OpenAI embeddings + Astra DB vector search + `gpt-4o-mini` streaming. See README.md for setup.

## Commands

- `npm install --legacy-peer-deps` — the flag is still required: `@langchain/community@1` declares `@browserbasehq/stagehand@1` as a peer, which wants `openai@4` (we don't use stagehand).
- `npm run dev` — dev server on :3000 (Turbopack).
- `npm run build` — must pass with no env vars set; keep API clients out of module scope.
- `npx tsc --noEmit` — type-check (there is no test suite; ESLint is not configured).
- `npm run seed` — runs `scripts/loadDb.ts` via ts-node. Costs OpenAI credits; don't run it without asking. `npm run seed -- <url> [url...]` seeds only those URLs. Idempotent (see below). To test, export `ASTRA_DB_COLLECTION=f1_seed_test_<x>` in the shell (shell vars override `.env`), seed one URL, then drop that collection.

## Architecture

- `app/api/chat/route.ts` — validates body → embeds last message (`text-embedding-3-small`) → Astra `find({}, { sort: { $vector }, limit: 10 })` → system prompt with context → `gpt-4o-mini` stream → plain-text `ReadableStream`.
- `app/page.tsx` — `useChat({ streamProtocol: "text" })` from `ai/react` (ai SDK v4).
- `scripts/loadDb.ts` — Puppeteer scrape (`document.body.innerText`) → `RecursiveCharacterTextSplitter(512/100)` from `@langchain/textsplitters` → skip chunks already stored → batch-embed → `insertMany({ _id, url, text, $vector })` → delete that URL's chunks no longer on the page. `_id` = sha256(url + "\n" + text). Exits 1 if any URL/chunk failed or on a fatal error.

## Conventions and gotchas

- **Stream protocol must match.** The route returns raw text, so `useChat` needs `streamProtocol: "text"`. Switching the route to the AI SDK data-stream format means removing that option. A mismatch fails silently with "Failed to parse stream string".
- **Create clients inside the handler** (`new OpenAI`, `new DataAPIClient`), not at module top level, or `next build` fails at "Collecting page data" without env vars.
- **Errors:** return `{ error }` JSON via `jsonError`/`toUserError` (maps OpenAI 401/404/429). Log with `logError`, never log request headers or env values. The DB lookup failing must not fail the request; it falls back to no context.
- Send only `{ role, content }` to OpenAI; `useChat` messages carry extra fields.
- Embedding model and dimension (1536) must match between `route.ts` and `scripts/loadDb.ts`.
- `scripts/` is excluded from `tsconfig.json` so the Next build doesn't type-check it; ts-node still runs it (CommonJS override in `tsconfig.json`).
- Astra collection names allow only `[A-Za-z0-9_]`, max 48 chars (`f1-chat-bot` is rejected; use `f1_chat_bot`).
- Seeded docs are `{ _id, url, text, $vector }`. Collections seeded before deterministic ids (e.g. the existing `f1_chat_bot`) have random ids and no `url`, so drop one before re-seeding it or every chunk gets stored twice.
- Both files use the default Astra keyspace; `ASTRA_DB_NAMESPACE` is read but not passed to `client.db()`.
- `.env` holds real secrets: never print or commit it. Required vars: `OPENAI_API_KEY`, `ASTRA_DB_API_ENDPOINT`, `ASTRA_DB_APPLICATION_TOKEN`, `ASTRA_DB_NAMESPACE`, `ASTRA_DB_COLLECTION`.
- Components are untyped JS-style TSX (`strict: false`); match the surrounding style.
