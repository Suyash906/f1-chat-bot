import type { UIMessage } from "ai";

// AI SDK v5+ messages carry their text in `parts`; join the text parts into one string.
export const getMessageText = (message: UIMessage): string =>
    message.parts
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("");
