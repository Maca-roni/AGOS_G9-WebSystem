import { useEffect, useRef, useState } from "react";
import { CircleAlert, SendHorizontal, MoveRight, Paperclip, UserRound, X } from "lucide-react";
import { Link } from "react-router-dom";
import chatbotIcon from "../assets/chatbot-icon.png";
import ChatMarkdown from "../components/ChatMarkdown";
import { askChat } from "../services/chat";
import "../chatbot.css";

const INITIAL_MESSAGE = {
    role: "assistant",
    content: "Hi, I'm **Agos**, your disaster preparedness assistant for Batangas City and the Philippines.\n\nAsk me about floods, typhoons, earthquakes, Taal Volcano, evacuation, or go-bags. For live flood status and routes, check the Flood Map, Transportation, and Announcements pages.",
    timestamp: new Date(),
};

const QUICK_PROMPTS = [
    "What should I prepare before heavy rain?",
    "What should I do if floodwater is rising?",
    "Go-bag checklist for my family",
    "What do PAGASA typhoon wind signals mean?",
    "What should I do during an earthquake?",
    "Taal Volcano alert levels explained",
];

function formatTime(timestamp) {
    return new Intl.DateTimeFormat("en-PH", {
        hour: "numeric",
        minute: "2-digit",
    }).format(timestamp instanceof Date ? timestamp : new Date(timestamp));
}

function ChatbotWindow({ isOpen, onClose }) {
    const messagesRef = useRef(null);
    const inputRef = useRef(null);
    const shouldScrollRef = useRef(false);
    const isNearBottomRef = useRef(true);
    const [messages, setMessages] = useState([INITIAL_MESSAGE]);
    const [input, setInput] = useState("");
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState("");

    function scrollMessagesToBottom(behavior = "smooth") {
        const container = messagesRef.current;
        if (!container) return;
        container.scrollTo({ top: container.scrollHeight, behavior });
    }

    function handleMessagesScroll() {
        const container = messagesRef.current;
        if (!container) return;
        isNearBottomRef.current = container.scrollHeight - container.scrollTop - container.clientHeight < 48;
    }

    useEffect(() => {
        const container = messagesRef.current;
        if (!container) return undefined;

        const resizeObserver = new ResizeObserver(() => {
            if (shouldScrollRef.current || isNearBottomRef.current) {
                scrollMessagesToBottom();
                shouldScrollRef.current = false;
            }
        });
        const mutationObserver = new MutationObserver(() => {
            if (shouldScrollRef.current || isNearBottomRef.current) {
                scrollMessagesToBottom();
                shouldScrollRef.current = false;
            }
        });
        resizeObserver.observe(container);
        mutationObserver.observe(container, { childList: true, subtree: true, characterData: true });
        return () => {
            resizeObserver.disconnect();
            mutationObserver.disconnect();
        };
    }, []);

    useEffect(() => {
        if (!isOpen) return;
        shouldScrollRef.current = true;
        requestAnimationFrame(() => scrollMessagesToBottom());
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen) return undefined;

        const handleKeyDown = (event) => {
            if (event.key === "Escape") onClose();
        };
        document.addEventListener("keydown", handleKeyDown);
        inputRef.current?.focus();
        return () => document.removeEventListener("keydown", handleKeyDown);
    }, [isOpen, onClose]);

    useEffect(() => {
        if (shouldScrollRef.current || isNearBottomRef.current) {
            requestAnimationFrame(() => {
                scrollMessagesToBottom();
                shouldScrollRef.current = false;
            });
        }
    }, [messages, isLoading, error]);

    async function handleSubmit(event, prompt = input) {
        event?.preventDefault();
        const text = prompt.trim();

        if (!text || isLoading) return;

        const userMessage = { role: "user", content: text, timestamp: new Date() };
        const conversation = [...messages, userMessage];

        shouldScrollRef.current = true;
        setMessages(conversation);
        setInput("");
        setError("");
        setIsLoading(true);

        try {
            // Send earlier turns (not the new one) so Agos can follow the conversation.
            const history = messages.map(({ role, content }) => ({ role, content }));
            const result = await askChat(text, history);
            setMessages((currentMessages) => [
                ...currentMessages,
                { role: "assistant", content: result.reply, provider: result.provider, timestamp: new Date() },
            ]);
        } catch (requestError) {
            setError(requestError.message);
        } finally {
            setIsLoading(false);
        }
    }

    return (
        <section
            className={`chatbot-panel ${isOpen ? "chatbot-panel-open" : "chatbot-panel-closed"}`}
            aria-hidden={!isOpen}
        >
            <header className="chatbot-header">
                <img src={chatbotIcon} alt="" className="chatbot-header-avatar" />
                <div className="chatbot-header-info">
                    <h2>Agos</h2>
                    <p><span className="chatbot-online-dot" /> Online</p>
                </div>
                <button
                    type="button"
                    className="chatbot-close"
                    onClick={onClose}
                    aria-label="Close AGOS Assistant"
                    title="Close chat"
                >
                    <X size={18} aria-hidden="true" />
                </button>
            </header>

            <div ref={messagesRef} className="chatbot-messages" onScroll={handleMessagesScroll}>
                {messages.map((message, index) => (
                    <div
                        key={`${message.role}-${index}`}
                        className={`chatbot-message-row ${message.role === "user" ? "chatbot-message-user" : "chatbot-message-bot"}`}
                    >
                        {message.role === "assistant" && <img src={chatbotIcon} alt="" className="chatbot-message-avatar" />}
                        <div>
                            <div className={`chatbot-bubble ${message.role === "assistant" ? "chatbot-bubble-rich" : ""}`}>
                                {message.role === "assistant"
                                    ? <ChatMarkdown content={message.content} />
                                    : message.content}
                            </div>
                            <span className="chatbot-timestamp">{formatTime(message.timestamp)}</span>
                        </div>
                        {message.role === "user" && <span className="chatbot-user-avatar"><UserRound size={20} /></span>}
                    </div>
                ))}

                {isLoading && (
                    <div className="chatbot-message-row chatbot-message-bot">
                        <img src={chatbotIcon} alt="" className="chatbot-message-avatar" />
                        <div className="chatbot-bubble chatbot-thinking" aria-label="Agos is typing">
                            <span /><span /><span />
                        </div>
                    </div>
                )}

                {messages.length === 1 && (
                    <div className="chatbot-prompts">
                        {QUICK_PROMPTS.map((prompt) => (
                            <button
                                key={prompt}
                                type="button"
                                onClick={(event) => handleSubmit(event, prompt)}
                                className="chatbot-prompt"
                            >
                                {prompt}
                            </button>
                        ))}
                    </div>
                )}

                {error && (
                    <p className="chatbot-error">
                        {error}
                    </p>
                )}
            </div>

            <form className="chatbot-input-row" onSubmit={handleSubmit}>
                <button type="button" className="chatbot-attachment" aria-label="Attach a file">
                    <Paperclip size={18} />
                </button>
                <input
                    type="text" id="chat-input"
                    ref={inputRef}
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    disabled={isLoading}
                    placeholder="Type a message..."
                    className="chatbot-input"
                />

                <button
                    type="submit"
                    aria-label="Send message"
                    disabled={isLoading || !input.trim()}
                    className="chatbot-send"
                >
                    <SendHorizontal size={18} />
                </button>
            </form>

            <div className="chatbot-emergency">
                <CircleAlert size={16} aria-hidden="true" />
                <p className="chatbot-emergency-text">In an emergency, contact your local hotline.</p>

                <Link to="/emergency" className="chatbot-emergency-link">
                    Hotlines <MoveRight size={13} />
                </Link>
            </div>
        </section>
    );
}

export default ChatbotWindow;