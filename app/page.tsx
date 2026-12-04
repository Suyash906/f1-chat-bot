"use client"

import { useEffect, useRef, useState } from "react";
import Image from "next/image"
import f1gpt from "./assets/f1gpt.png";
import { useChat } from "@ai-sdk/react";
import { TextStreamChatTransport } from "ai";
import Bubble from "./components/Bubble";
import LoadingBubble from "./components/LoadingBubble";
import PromptSugesstionRow from "./components/PromptSugesstionRow";
import { getMessageText } from "./lib/messageText";

// The route streams plain text, so use the text transport. Send the route its
// existing `{ messages: [{ role, content }] }` body instead of the SDK's UI messages.
const transport = new TextStreamChatTransport({
    api: "/api/chat",
    prepareSendMessagesRequest: ({ messages }) => ({
        body: {
            messages: messages.map((message) => ({ role: message.role, content: getMessageText(message) })),
        },
    }),
});

// useChat throws an Error whose message is the response body; our API returns { error: "..." }.
const getErrorMessage = (error: Error): string => {
    try {
        const parsed = JSON.parse(error.message);
        if (parsed && typeof parsed.error === "string") return parsed.error;
    } catch {
        // Not JSON; fall through.
    }
    return error.message?.trim() || "Something went wrong. Please try again.";
};

const Home = () => {
    const {sendMessage, status, messages, error, regenerate} = useChat({
        transport,
        onError: (err) => console.error("Chat request failed:", err),
    })
    const [input, setInput] = useState("");
    const isLoading = status === "submitted" || status === "streaming";
    const noMessages = !messages || messages.length === 0;
    const bottomRef = useRef<HTMLDivElement>(null);

    // Keep the newest message in view as replies stream in.
    useEffect(() => {
        bottomRef.current?.scrollIntoView({ block: "end" });
    }, [messages, isLoading, error]);

    const handlePrompt = ( promptText ) => {
        sendMessage({ text: promptText });
    }

    const handleSubmit = (e) => {
        e.preventDefault();
        if (!input.trim()) return;
        sendMessage({ text: input });
        setInput("");
    }
    return(
        <main>
            <Image src={f1gpt} width="250" alt="F1GPT" className={noMessages ? "logo" : "logo compact"}/>
            <section className={noMessages?"":"populated"}>
                {noMessages ? (
                    <>
                        <p className="starter-text">
                            The Ultimate place for Formula One Super fans
                            Ask F1GPT anything about the fantastic topic of F1 racing
                            and it will come back with most up-to-date answers.
                            We hope you enjoy!
                        </p>
                        <br/>
                        <PromptSugesstionRow onPromptClick={handlePrompt}/>
                    </>

                ):(
                    <>
                    {messages.map((message) => <Bubble key={message.id} message={message} /> )}
                    {isLoading && <LoadingBubble/>}
                    {error && !isLoading && (
                        <div className="bubble error-bubble" role="alert">
                            <span>{getErrorMessage(error)}</span>
                            <button type="button" className="retry-button" onClick={() => regenerate()}>Retry</button>
                        </div>
                    )}
                    <div ref={bottomRef}/>
                    </>
                )}
            </section>
            <form onSubmit={handleSubmit}>
                <input className="question-box" onChange={(e) => setInput(e.target.value)} value={input} placeholder="Ask me something..."/>
                <input type="submit"/>
            </form>
        </main>
    )
}

export default Home;