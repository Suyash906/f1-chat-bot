"use client"

import { useEffect, useRef } from "react";
import Image from "next/image"
import f1gpt from "./assets/f1gpt.png";
import {useChat} from "ai/react";
import { Message } from "ai";
import Bubble from "./components/Bubble";
import LoadingBubble from "./components/LoadingBubble";
import PromptSugesstionRow from "./components/PromptSugesstionRow";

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
    const {append, isLoading, messages, input, handleInputChange, handleSubmit, error, reload} = useChat({
        streamProtocol: "text",
        onError: (err) => console.error("Chat request failed:", err),
    })
    const noMessages = !messages || messages.length === 0;
    const bottomRef = useRef<HTMLDivElement>(null);

    // Keep the newest message in view as replies stream in.
    useEffect(() => {
        bottomRef.current?.scrollIntoView({ block: "end" });
    }, [messages, isLoading, error]);

    const handlePrompt = ( promptText ) => {
        const msg: Message = {
            id: crypto.randomUUID(),
            content: promptText,
            role: "user"
        }
        append(msg);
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
                    {messages.map((message, index) => <Bubble key={`message-${index}`} message={message} /> )}
                    {isLoading && <LoadingBubble/>}
                    {error && !isLoading && (
                        <div className="bubble error-bubble" role="alert">
                            <span>{getErrorMessage(error)}</span>
                            <button type="button" className="retry-button" onClick={() => reload()}>Retry</button>
                        </div>
                    )}
                    <div ref={bottomRef}/>
                    </>
                )}
            </section>
            <form onSubmit={handleSubmit}>
                <input className="question-box" onChange={handleInputChange} value={input} placeholder="Ask me something..."/>
                <input type="submit"/>
            </form>
        </main>
    )
}

export default Home;