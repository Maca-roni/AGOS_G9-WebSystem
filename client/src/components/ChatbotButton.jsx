import { forwardRef } from "react";
import chatbotIcon from "../assets/chatbot-icon.png";

const ChatbotButton = forwardRef(function ChatbotButton({ onClick, isOpen }, ref) {
    if (isOpen) return null;

    return (
        <button
            ref={ref}
            type="button"
            onClick={onClick}
            aria-label="Open AGOS Assistant"
            title="Need help?"
            className="chatbot-toggle"
        >
            <img src={chatbotIcon} alt="" className="chatbot-toggle-avatar" />
            <span className="chatbot-toggle-label">Need help?</span>
        </button>
    );
});

export default ChatbotButton;
