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
- **Frontend:** Next.js 15 App Router + Vercel AI SDK `useChat`

If the vector lookup fails (DB unreachable or not configured), the chat still answers from the model's own knowledge and logs a warning.

## Prerequisites

- Node.js 20+
- An OpenAI API key with credits
- An Astra DB **Serverless (Vector)** database

## Setup

1. Install dependencies:

   ```bash
   npm install --legacy-peer-deps
   ```

   `--legacy-peer-deps` is required: an optional peer of `@langchain/community` pins `openai@4`, while this project uses `openai@5`.

2. Create a `.env` file in the project root:

   ```env
   OPENAI_API_KEY=sk-...
   ASTRA_DB_API_ENDPOINT=https://<db-id>-<region>.apps.astra.datastax.com
   ASTRA_DB_APPLICATION_TOKEN=AstraCS:...
   ASTRA_DB_NAMESPACE=default_keyspace
   ASTRA_DB_COLLECTION=f1gpt
   ```

   The endpoint and token are on the database's page in the Astra dashboard. The code currently always uses `default_keyspace`; `ASTRA_DB_NAMESPACE` is read but not applied.

3. Seed the vector database:

   ```bash
   npm run seed
   ```

   This scrapes the URLs listed in `scripts/loadDb.ts`, embeds each chunk and inserts it. It uses OpenAI credits, and re-running it inserts duplicate chunks; drop the collection first if you want a clean reload.

   > **Note:** the collection definition in `scripts/loadDb.ts` includes an Astra "vectorize" `service` block that expects an OpenAI key named `OPENAI_API_KEY` to be configured under Astra → Settings → Integrations. Either add that integration, or remove the `service` block (the script computes its own embeddings, so it isn't needed).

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
| `npm run seed` | Scrape, embed and load F1 data into Astra DB |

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

- Replies are rendered as plain text; markdown from the model is not formatted.
- Answers are only as current as the last seed run.
