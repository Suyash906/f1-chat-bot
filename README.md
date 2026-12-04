# F1GPT — Formula One RAG Chatbot

A Next.js chat app that answers Formula One questions using retrieval-augmented generation (RAG). F1 web pages are scraped, chunked, embedded with OpenAI, and stored in an Astra DB vector collection. At question time, the most similar chunks are retrieved and passed to the chat model as context.

## How it works

```
                 seed (one-off)                                 chat (per request)
┌───────────────────────────────────────┐    ┌──────────────────────────────────────────────┐
│ scripts/loadDb.ts                     │    │ app/page.tsx  (useChat, text stream)         │
│  Puppeteer scrape ─► split (512/100)  │    │      │ POST /api/chat                        │
│  ─► OpenAI embeddings ─► Astra DB     │    │      ▼                                       │
└───────────────────────────────────────┘    │ app/api/chat/route.ts                        │
                                             │  embed question ─► Astra vector search (10)  │
                                             │  ─► gpt-4o-mini with context ─► stream text  │
                                             └──────────────────────────────────────────────┘
```

- **Embeddings:** `text-embedding-3-small` (1536 dimensions, cosine similarity)
- **Chat model:** `gpt-4o-mini`
- **Vector store:** DataStax Astra DB (Serverless Vector)
- **Frontend:** Next.js 16 App Router + Vercel AI SDK v7 `useChat` (`TextStreamChatTransport`)

If the vector lookup fails (DB unreachable or not configured), the chat still answers from the model's own knowledge and logs a warning.

## Prerequisites

- Node.js 22.12+ (required by Puppeteer 26, `openai@7` and `ai@7`)
- An OpenAI API key with credits
- An Astra DB **Serverless (Vector)** database

## Setup

1. Install dependencies:

   ```bash
   npm install --legacy-peer-deps
   ```

   `--legacy-peer-deps` is required: `@langchain/community` lists `@browserbasehq/stagehand` (unused here) as a peer, and it pins `openai@4` / `zod@3`, while this project uses `openai@7` and `zod@4`.

2. Create a `.env` file in the project root:

   ```env
   OPENAI_API_KEY=sk-...
   ASTRA_DB_API_ENDPOINT=https://<db-id>-<region>.apps.astra.datastax.com
   ASTRA_DB_APPLICATION_TOKEN=AstraCS:...
   ASTRA_DB_NAMESPACE=default_keyspace
   ASTRA_DB_COLLECTION=f1gpt
   ```

   The endpoint and token are on the database's page in the Astra dashboard. The collection name may only contain letters, numbers and underscores (no hyphens), up to 48 characters. The code currently always uses `default_keyspace`; `ASTRA_DB_NAMESPACE` is read but not applied.

3. Seed the vector database:

   ```bash
   npm run seed
   ```

   This creates the vector collection if needed (1536 dimensions, cosine), scrapes the URLs listed in `scripts/loadDb.ts`, embeds each chunk with OpenAI and inserts it. It uses OpenAI credits.

   Re-running is safe. Each chunk's `_id` is a hash of its URL and text, so chunks that are already stored are skipped and not re-embedded. A URL's chunks that are no longer on the page are deleted, unless the new scrape is less than half the size of what's stored (usually a blocked page). The script exits non-zero if any URL fails.

   To seed only specific pages:

   ```bash
   npm run seed -- https://en.wikipedia.org/wiki/Jessica_Hawkins
   ```

   To try it without touching your real collection, override the collection name in the shell (it takes precedence over `.env`), then drop that collection in the Astra dashboard afterwards:

   ```bash
   ASTRA_DB_COLLECTION=f1_seed_test npm run seed -- <url>
   ```

   Collections seeded before this change have random ids and no `url` field, so re-seeding them would add every chunk a second time. Drop such a collection once before re-seeding.

4. Run the app:

   ```bash
   npm run dev
   ```

   Open http://localhost:3000.

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start the dev server (Turbopack) |
| `npm run build` | Production build (does not need env vars) |
| `npm start` | Serve the production build |
| `npm run seed [-- <url>...]` | Scrape, embed and load F1 data into Astra DB (all URLs, or only the given ones) |

## API

`POST /api/chat`

```json
{ "messages": [{ "role": "user", "content": "Who won the 2021 championship?" }] }
```

Returns a streamed `text/plain` response. Errors return JSON `{ "error": "..." }`:

| Status | Cause |
|---|---|
| 400 | Invalid JSON, empty `messages`, or last message has no text |
| 401 | OpenAI API key invalid |
| 404 | OpenAI model unavailable |
| 429 | OpenAI quota exhausted or rate-limited |
| 500 | Missing `OPENAI_API_KEY` or unexpected error |

The UI shows these as an error bubble with a Retry button.

## Project structure

```
app/
  api/chat/route.ts        RAG chat endpoint
  page.tsx                 Chat UI
  layout.tsx               Root layout + metadata
  global.css               Styles
  components/              Bubble, LoadingBubble, prompt suggestion row/button
  assets/                  Logo and background
scripts/
  loadDb.ts                Seed script (run with ts-node)
```

## Known limitations

- Answers are only as current as the last seed run.
