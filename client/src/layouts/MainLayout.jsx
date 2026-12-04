import Navbar from "../components/Navbar.jsx";
import {Outlet} from "react-router-dom";
import Footer from "../components/Footer";
import ChatbotButton from "../components/ChatbotButton";
import ChatbotWindow from "../pages/ChatbotWindow";
import { useEffect, useRef, useState } from "react";
import ScrollToTop from "../components/ScrollToTop";

function MainLayout(){

    const [isChatbotOpen, setIsChatbotOpen] = useState(false);
    const chatbotLauncher = useRef(null);
    const wasChatbotOpen = useRef(false);

    useEffect(() => {
        if (wasChatbotOpen.current && !isChatbotOpen) chatbotLauncher.current?.focus();
        wasChatbotOpen.current = isChatbotOpen;
    }, [isChatbotOpen]);

    return (
        <>
            <ScrollToTop />
            
            <Navbar />

            <main>
                <Outlet />
            </main>
            
            <Footer />

            <ChatbotWindow isOpen={isChatbotOpen} onClose={() => setIsChatbotOpen(false)} />

            <ChatbotButton
                ref={chatbotLauncher}
                onClick={() => setIsChatbotOpen(true)}
                isOpen={isChatbotOpen}
            />
        </>
    )
}

export default MainLayout;