import { useEffect, useRef, useState } from "react";

export default function useSpeechRecognition(onFinalTranscript) {
    const recognitionRef = useRef(null);
    const finalTranscriptRef = useRef("");
    const onFinalTranscriptRef = useRef(onFinalTranscript);
    const [isListening, setIsListening] = useState(false);
    const [transcript, setTranscript] = useState("");
    const [error, setError] = useState("");
    const isSupported = typeof window !== "undefined"
        && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

    useEffect(() => {
        onFinalTranscriptRef.current = onFinalTranscript;
    }, [onFinalTranscript]);

    // Detach browser event handlers before aborting so unmount cannot trigger state updates.
    useEffect(() => () => {
        const recognition = recognitionRef.current;
        if (!recognition) return;

        recognition.onstart = null;
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        recognition.abort();
        recognitionRef.current = null;
    }, []);

    function start() {
        if (!isSupported || recognitionRef.current) return;

        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        const recognition = new SpeechRecognition();
        recognitionRef.current = recognition;
        finalTranscriptRef.current = "";
        setTranscript("");
        setError("");

        recognition.lang = "en-PH";
        recognition.interimResults = true;
        recognition.continuous = false;
        recognition.onstart = () => setIsListening(true);
        recognition.onresult = (event) => {
            let finalTranscript = "";
            let interimTranscript = "";

            for (let index = 0; index < event.results.length; index += 1) {
                const result = event.results[index];
                if (result.isFinal) {
                    finalTranscript += result[0].transcript;
                } else {
                    interimTranscript += result[0].transcript;
                }
            }

            finalTranscriptRef.current = finalTranscript;
            setTranscript(finalTranscript + interimTranscript);
        };
        recognition.onerror = (event) => {
            setError(event.error || "unknown");
        };
        recognition.onend = () => {
            recognitionRef.current = null;
            setIsListening(false);
            setTranscript(finalTranscriptRef.current);

            const finalTranscript = finalTranscriptRef.current.trim();
            if (finalTranscript) onFinalTranscriptRef.current?.(finalTranscript);
        };

        try {
            recognition.start();
        } catch (startError) {
            recognitionRef.current = null;
            setIsListening(false);
            setError(startError.name || "unknown");
        }
    }

    function stop() {
        recognitionRef.current?.stop();
    }

    return { isSupported, isListening, transcript, error, start, stop };
}
