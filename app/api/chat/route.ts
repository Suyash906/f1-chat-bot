import OpenAI from "openai";
import { DataAPIClient } from "@datastax/astra-db-ts";// optional

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

const jsonError = (message: string, status: number) =>
    Response.json({ error: message }, { status });

// Map an error (usually an OpenAI APIError) to a user-friendly message and status code.
const toUserError = (err: unknown): { message: string; status: number } => {
    if (err instanceof OpenAI.APIError) {
        switch (err.status) {
            case 401:
                return { message: "OpenAI API key is invalid", status: 401 };
            case 429:
                return {
                    message: "OpenAI quota exceeded or rate limit reached. Please try again later or check your plan and billing.",
                    status: 429,
                };
            case 404:
                return { message: "The requested OpenAI model is unavailable", status: 404 };
        }
    }
    return { message: "Something went wrong while generating a response. Please try again.", status: 500 };
};

// Log enough detail to debug without dumping request headers (which carry the API key).
const logError = (context: string, err: unknown) => {
    if (err instanceof OpenAI.APIError) {
        console.error(`${context}: OpenAI APIError status=${err.status} code=${err.code ?? "n/a"} type=${err.type ?? "n/a"} message=${err.message}`);
    } else if (err instanceof Error) {
        console.error(`${context}: ${err.name}: ${err.message}`, err.stack);
    } else {
        console.error(`${context}:`, err);
    }
};

export async function POST(req: Request) {
    const {
        ASTRA_DB_COLLECTION,
        ASTRA_DB_API_ENDPOINT,
        ASTRA_DB_APPLICATION_TOKEN,
        OPENAI_API_KEY
    } = process.env

    // Validate the request body.
    let body: unknown;
    try {
        body = await req.json();
    } catch {
        return jsonError("Request body must be valid JSON", 400);
    }
    const rawMessages = (body as { messages?: unknown } | null)?.messages;
    if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
        return jsonError("`messages` must be a non-empty array", 400);
    }
    const latestMessage = rawMessages[rawMessages.length - 1]?.content;
    if (typeof latestMessage !== "string" || latestMessage.trim() === "") {
        return jsonError("The last message must have non-empty string content", 400);
    }

    // Only send role/content to OpenAI (useChat adds id, createdAt, etc.).
    const messages: ChatMessage[] = rawMessages
        .filter((m): m is { role: ChatMessage["role"]; content: string } =>
            !!m && ["system", "user", "assistant"].includes(m.role) && typeof m.content === "string")
        .map(({ role, content }) => ({ role, content }));

    if (!OPENAI_API_KEY) {
        console.error("Chat API misconfigured: OPENAI_API_KEY is not set");
        return jsonError("Server is not configured: missing OpenAI API key", 500);
    }

    try {
        const openai = new OpenAI({ apiKey: OPENAI_API_KEY });

        let docContext = ""

        const embedding = await openai.embeddings.create({
            model: "text-embedding-3-small",
            input: latestMessage,
            encoding_format: "float"
        })

        if (!ASTRA_DB_API_ENDPOINT || !ASTRA_DB_APPLICATION_TOKEN || !ASTRA_DB_COLLECTION) {
            console.warn("Astra DB env vars missing (ASTRA_DB_API_ENDPOINT / ASTRA_DB_APPLICATION_TOKEN / ASTRA_DB_COLLECTION); answering without retrieved context");
        } else {
            try {
                const client = new DataAPIClient(ASTRA_DB_APPLICATION_TOKEN);
                // Same as scripts/loadDb.ts: default keyspace.
                const db = client.db(ASTRA_DB_API_ENDPOINT);
                const collection = db.collection(ASTRA_DB_COLLECTION)
                const cursor = collection.find({}, {
                    sort: {
                        $vector: embedding.data[0].embedding,
                    },
                    limit: 10
                })

                const documents = await cursor.toArray();

                const docMap = documents?.map(doc => doc.text)

                docContext = JSON.stringify(docMap);
            } catch(err) {
                logError(`Astra DB vector lookup failed for collection "${ASTRA_DB_COLLECTION}"; continuing without retrieved context`, err);
            }
        }

        const template: ChatMessage = {
            role: "system",
            content: `You are an AI assistant who knows everything about Formula One.
            Use the below context to augment what you know about Formula One racing.
            The context will provide with the most recent page data from wikipidea,
            the official F1 website and others.
            If the context does not include the information you need to answer based on your existing knowlegde and don't mention the source of your information or what the context does or does not incude.
            Format responses using markdown where applicable and don't return images.
            ------------
            START CONTEXT
            ${docContext}
            END CONTEXT
            ------------
            Question: ${latestMessage}
            ------------
            `
        }

        const response = await openai.chat.completions.create({
            model: "gpt-4o-mini",
            stream: true,
            messages: [template, ...messages]
        })

        const encoder = new TextEncoder();
        const stream = new ReadableStream({
            async start(controller) {
                try {
                    for await (const chunk of response) {
                        const content = chunk.choices[0]?.delta?.content;
                        if (content) {
                            controller.enqueue(encoder.encode(content));
                        }
                    }
                    controller.close();
                } catch (err) {
                    // Headers are already sent, so we can't change the status; abort the stream instead.
                    logError("OpenAI stream failed mid-response", err);
                    controller.error(err);
                }
            },
            cancel() {
                // Client disconnected; stop pulling from OpenAI.
                response.controller.abort();
            },
        });

        return new Response(stream, {
            headers: {
                "Content-Type": "text/plain; charset=utf-8",
            },
        });

    } catch(err) {
        logError("Chat API request failed", err);
        const { message, status } = toUserError(err);
        return jsonError(message, status);
    }
}
