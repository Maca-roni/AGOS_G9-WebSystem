import { forwardRef } from "react";
import chatbotIcon from "../assets/chatbot-icon.png";

const ChatbotButton = forwardRef(function ChatbotButton({ onClick, isOpen, isVisible, style }, ref) {
    return (
        <button
            ref={ref}
            type="button"
            onClick={onClick}
            aria-label={isOpen ? "Close AGOS Assistant" : "Open AGOS Assistant"}
            aria-expanded={isOpen}
            aria-hidden={!isVisible}
            title={isOpen ? "Close chat" : "Need help?"}
            className="chatbot-toggle"
            tabIndex={isVisible ? 0 : -1}
            style={style}
        >
            <img src={chatbotIcon} alt="" className="chatbot-toggle-avatar" />
            <span className="chatbot-toggle-label">{isOpen ? "Close" : "Need help?"}</span>
        </button>
    );
});

export default ChatbotButton;
