import Navbar from "../components/Navbar.jsx";
import {Outlet} from "react-router-dom";
import Footer from "../components/Footer";
import ChatbotButton from "../components/ChatbotButton";
import ChatbotWindow from "../pages/ChatbotWindow";
import { useEffect, useRef, useState } from "react";
import ScrollToTop from "../components/ScrollToTop";

function MainLayout(){

    const [isChatbotOpen, setIsChatbotOpen] = useState(false);
    const [launcherPosition, setLauncherPosition] = useState({ bottom: 16, visible: true });
    const chatbotLauncher = useRef(null);
    const wasChatbotOpen = useRef(false);

    useEffect(() => {
        if (wasChatbotOpen.current && !isChatbotOpen) chatbotLauncher.current?.focus();
        wasChatbotOpen.current = isChatbotOpen;
    }, [isChatbotOpen]);

    useEffect(() => {
        let animationFrameId = null;

        const updateLauncherPosition = () => {
            if (animationFrameId !== null) return;

            animationFrameId = window.requestAnimationFrame(() => {
                animationFrameId = null;
                const launcher = chatbotLauncher.current;
                if (!launcher) return;

                const viewportHeight = window.innerHeight;
                const launcherRect = launcher.getBoundingClientRect();
                let bottom = 16;
                let visible = true;

                document.querySelectorAll(".leaflet-control-attribution").forEach((obstacle) => {
                    const obstacleRect = obstacle.getBoundingClientRect();
                    const launcherTop = viewportHeight - bottom - launcherRect.height;
                    const launcherBottom = viewportHeight - bottom;
                    const overlapsHorizontally = launcherRect.right > obstacleRect.left
                        && launcherRect.left < obstacleRect.right;
                    const overlapsVertically = launcherBottom > obstacleRect.top
                        && launcherTop < obstacleRect.bottom;

                    if (!overlapsHorizontally || !overlapsVertically) return;

                    bottom = Math.max(bottom, viewportHeight - obstacleRect.top + 8);
                    if (viewportHeight - bottom - launcherRect.height < 0) visible = false;
                });

                setLauncherPosition((current) => (
                    current.bottom === bottom && current.visible === visible
                        ? current
                        : { bottom, visible }
                ));
            });
        };

        updateLauncherPosition();
        window.addEventListener("scroll", updateLauncherPosition, true);
        window.addEventListener("resize", updateLauncherPosition);
        const mutationObserver = new MutationObserver(updateLauncherPosition);
        mutationObserver.observe(document.body, { childList: true, subtree: true });

        return () => {
            window.removeEventListener("scroll", updateLauncherPosition, true);
            window.removeEventListener("resize", updateLauncherPosition);
            mutationObserver.disconnect();
            if (animationFrameId !== null) {
                window.cancelAnimationFrame(animationFrameId);
            }
        };
    }, []);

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
                onClick={() => setIsChatbotOpen((open) => !open)}
                isOpen={isChatbotOpen}
                isVisible={launcherPosition.visible}
                style={{
                    bottom: `${launcherPosition.bottom}px`,
                    visibility: launcherPosition.visible ? "visible" : "hidden",
                    pointerEvents: launcherPosition.visible ? "auto" : "none",
                }}
            />
        </>
    )
}

export default MainLayout;