import { createHash } from "node:crypto";
import {
    DataAPIClient,
    DataAPIResponseError,
    CollectionInsertManyError,
} from "@datastax/astra-db-ts";
import { PuppeteerWebBaseLoader } from "@langchain/community/document_loaders/web/puppeteer";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import OpenAI from "openai";

import "dotenv/config";

// Usage:
//   npm run seed                      seed every URL in DEFAULT_URLS
//   npm run seed -- <url> [url...]    seed only the given URLs
//
// Idempotent: each chunk's _id is sha256(url + chunk text), so chunks that are
// already stored are skipped (and not re-embedded) on a re-run, and a URL's
// chunks that are no longer on the page are deleted.

const DEFAULT_URLS = [
    "https://www.autosport.com/f1/",
    "http://www.gptoday.com/",
    "https://motorsportstats.com/",
    "https://en.wikipedia.org/wiki/2025_Formula_One_World_Championship",
    "https://en.wikipedia.org/wiki/2025_F1_Academy_season",
    "https://en.wikipedia.org/wiki/List_of_Formula_One_World_Drivers'_Champions",
    "https://en.wikipedia.org/wiki/List_of_Formula_One_Grand_Prix_winners",
    "https://en.wikipedia.org/wiki/List_of_Formula_One_circuits",
    "https://en.wikipedia.org/wiki/2026_Formula_One_World_Championship",
    // Aston Martin F1 Academy: Jessica Hawkins is the team's Head of Racing for F1 Academy.
    "https://en.wikipedia.org/wiki/Jessica_Hawkins",
    "https://www.formula1.com/en/latest/article/tina-hausmann-continues-with-aston-martin-for-2025-f1-academy-campaign.2XegxWMudnIqcnUJeMmXuV",
];

// Must match app/api/chat/route.ts.
const EMBEDDING_MODEL = "text-embedding-3-small";
const MODEL_DIMENSIONS = 1536;
const BATCH_SIZE = 50;
// Don't prune a URL's old chunks if the new scrape has fewer than half as many.
const MIN_PRUNE_RATIO = 0.5;

const REQUIRED_ENV = [
    "OPENAI_API_KEY",
    "ASTRA_DB_API_ENDPOINT",
    "ASTRA_DB_APPLICATION_TOKEN",
    "ASTRA_DB_COLLECTION",
] as const;

type ChunkDoc = { _id: string; url: string; text: string };

const splitter = new RecursiveCharacterTextSplitter({
    chunkSize: 512,
    chunkOverlap: 100,
});

const chunkId = (url: string, text: string) =>
    createHash("sha256").update(url).update("\n").update(text).digest("hex");

const isValidEmbedding = (embedding: unknown): embedding is number[] =>
    Array.isArray(embedding) &&
    embedding.length === MODEL_DIMENSIONS &&
    embedding.every((v) => typeof v === "number" && Number.isFinite(v));

const parseUrls = (args: string[]): string[] => {
    if (args.length === 0) return DEFAULT_URLS;
    for (const arg of args) {
        try {
            const { protocol } = new URL(arg);
            if (protocol !== "http:" && protocol !== "https:") throw new Error();
        } catch {
            throw new Error(`Not a valid http(s) URL: ${arg}`);
        }
    }
    return args;
};

// Uses the rendered visible text (innerText), not tag-stripped innerHTML: inline
// <script>/<style> contents and per-request tokens would otherwise end up in the
// chunks, bloating them and changing their ids between runs. The loader closes the browser.
const scrapePage = async (url: string): Promise<string> => {
    const loader = new PuppeteerWebBaseLoader(url, {
        launchOptions: { headless: true },
        gotoOptions: { waitUntil: "domcontentloaded" },
        evaluate: (page) => page.evaluate(() => document.body.innerText),
    });
    return (await loader.scrape()) ?? "";
};

const main = async () => {
    const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
    if (missing.length > 0) {
        throw new Error(`Missing required env vars: ${missing.join(", ")}`);
    }
    const {
        ASTRA_DB_COLLECTION,
        ASTRA_DB_API_ENDPOINT,
        ASTRA_DB_APPLICATION_TOKEN,
        OPENAI_API_KEY,
    } = process.env;

    const urls = parseUrls(process.argv.slice(2));
    console.log(`Target collection: '${ASTRA_DB_COLLECTION}' (${urls.length} URL(s))`);

    const openai = new OpenAI({ apiKey: OPENAI_API_KEY });
    const db = new DataAPIClient(ASTRA_DB_APPLICATION_TOKEN).db(ASTRA_DB_API_ENDPOINT);

    const existing = await db.listCollections({ nameOnly: true });
    if (existing.includes(ASTRA_DB_COLLECTION)) {
        console.log(`Collection '${ASTRA_DB_COLLECTION}' already exists.`);
    } else {
        console.log(`Creating collection '${ASTRA_DB_COLLECTION}'...`);
        await db.createCollection(ASTRA_DB_COLLECTION, {
            vector: { dimension: MODEL_DIMENSIONS, metric: "cosine" },
        });
    }
    const collection = db.collection(ASTRA_DB_COLLECTION);

    let inserted = 0;
    let alreadyStored = 0;
    let failedChunks = 0;
    let pruned = 0;
    const failedUrls: string[] = [];

    for (const url of urls) {
        console.log(`Processing ${url}`);
        try {
            const content = await scrapePage(url);
            const texts = await splitter.splitText(content);

            // Dedupe chunks repeated within the page, then drop ones already stored.
            const docs = new Map<string, ChunkDoc>();
            for (const text of texts) {
                const _id = chunkId(url, text);
                docs.set(_id, { _id, url, text });
            }
            const storedIds = new Set<string>();
            for await (const doc of collection.find({ url }, { projection: { _id: 1 } })) {
                storedIds.add(String(doc._id));
            }
            const pending = [...docs.values()].filter((d) => !storedIds.has(d._id));
            alreadyStored += docs.size - pending.length;
            console.log(`  ${docs.size} chunks, ${docs.size - pending.length} already stored, ${pending.length} new`);

            for (let i = 0; i < pending.length; i += BATCH_SIZE) {
                const batch = pending.slice(i, i + BATCH_SIZE);
                const res = await openai.embeddings.create({
                    model: EMBEDDING_MODEL,
                    input: batch.map((d) => d.text),
                    encoding_format: "float",
                });

                const rows = [];
                batch.forEach((doc, j) => {
                    const vector = res.data[j]?.embedding;
                    if (isValidEmbedding(vector)) {
                        rows.push({ ...doc, $vector: vector });
                    } else {
                        console.warn(`  Skipping chunk with invalid embedding: ${doc.text.slice(0, 80)}...`);
                        failedChunks++;
                    }
                });
                if (rows.length === 0) continue;

                try {
                    const { insertedCount } = await collection.insertMany(rows, { ordered: false });
                    inserted += insertedCount;
                } catch (err) {
                    if (!(err instanceof CollectionInsertManyError)) throw err;
                    // Duplicate ids (e.g. a concurrent run) are fine; anything else is a failure.
                    const notInserted = rows.length - err.insertedIds().length;
                    inserted += err.insertedIds().length;
                    const descriptors = err
                        .errors()
                        .flatMap((e) => (e instanceof DataAPIResponseError ? e.errorDescriptors : []));
                    const dupes = Math.min(
                        descriptors.filter((d) => d.errorCode === "DOCUMENT_ALREADY_EXISTS").length,
                        notInserted
                    );
                    alreadyStored += dupes;
                    if (dupes < notInserted) {
                        failedChunks += notInserted - dupes;
                        console.error(`  ${notInserted - dupes} chunk(s) from ${url} failed to insert:`, err.errors());
                    }
                }
            }

            // Remove this URL's chunks that are no longer on the page (e.g. rotating
            // promos, edited text), so the stored set mirrors the latest scrape. Skipped
            // when the scrape shrank a lot, which usually means a blocked or broken page.
            const stale = [...storedIds].filter((id) => !docs.has(id));
            if (stale.length > 0 && docs.size < storedIds.size * MIN_PRUNE_RATIO) {
                console.warn(
                    `  Scrape returned ${docs.size} chunks vs ${storedIds.size} stored; not pruning ${stale.length} old chunk(s).`
                );
            } else if (stale.length > 0) {
                for (let i = 0; i < stale.length; i += 100) {
                    const { deletedCount } = await collection.deleteMany({ _id: { $in: stale.slice(i, i + 100) } });
                    pruned += deletedCount;
                }
                console.log(`  Pruned ${stale.length} chunk(s) no longer on the page`);
            }
        } catch (error) {
            console.error(`Error processing URL ${url}:`, error);
            failedUrls.push(url);
        }
    }

    console.log(
        `Done. Inserted: ${inserted}, already stored: ${alreadyStored}, pruned: ${pruned}, failed chunks: ${failedChunks}, failed URLs: ${failedUrls.length}`
    );
    if (failedUrls.length > 0) {
        console.error(`Failed URLs:\n  ${failedUrls.join("\n  ")}`);
    }
    return failedUrls.length > 0 || failedChunks > 0 ? 1 : 0;
};

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        console.error("Seeding failed:", error);
        process.exit(1);
    });
