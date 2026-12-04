import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

// Open links from model answers in a new tab.
const markdownComponents = {
    a: ({ node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
};

const Bubble = ({message}) => {
    const { content, role} = message;
    return (
        <div className={`${role} bubble`}>
            {role === "assistant" ? (
                <div className="markdown">
                    <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                        {content}
                    </ReactMarkdown>
                </div>
            ) : (
                content
            )}
        </div>
    )
}

export default Bubble;
