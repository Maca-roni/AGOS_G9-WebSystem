import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import { supabase } from "../lib/supabaseClient";

const isSupported = typeof window !== "undefined"
    && "serviceWorker" in navigator
    && "PushManager" in window
    && "Notification" in window;
const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;

function decodeVapidKey(value) {
    const padding = "=".repeat((4 - (value.length % 4)) % 4);
    const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
    const raw = window.atob(base64);
    return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

function getFriendlyError(error) {
    return error instanceof Error ? error.message : "An unexpected error occurred.";
}

async function saveSubscription(subscription, userId) {
    const serialized = subscription.toJSON();
    const { error } = await supabase.from("push_subscriptions").upsert({
        user_id: userId || null,
        endpoint: serialized.endpoint,
        p256dh: serialized.keys?.p256dh,
        auth: serialized.keys?.auth,
        user_agent: navigator.userAgent,
    }, { onConflict: "endpoint" });
    if (error) throw error;
}

export default function usePushNotifications() {
    const { user } = useAuth();
    const [permission, setPermission] = useState(
        isSupported ? Notification.permission : "unsupported",
    );
    const [isSubscribed, setIsSubscribed] = useState(false);
    const [error, setError] = useState(() => {
        if (!isSupported) return "This browser does not support push notifications.";
        if (Notification.permission === "denied") {
            return "Notifications are blocked. Allow them in your browser's site settings.";
        }
        return "";
    });

    useEffect(() => {
        if (!isSupported) return undefined;
        let active = true;

        const initialize = async () => {
            try {
                const registration = await navigator.serviceWorker.register("/sw.js");
                const subscription = await registration.pushManager.getSubscription();
                if (!active) return;
                setIsSubscribed(Boolean(subscription));
                setPermission(Notification.permission);
                if (subscription && user?.id) {
                    await saveSubscription(subscription, user.id);
                }
            } catch (registrationError) {
                if (active) setError(`Unable to set up notifications: ${getFriendlyError(registrationError)}`);
            }
        };

        initialize();
        return () => {
            active = false;
        };
    }, [user?.id]);

    const subscribe = useCallback(async () => {
        if (!isSupported) {
            setError("This browser does not support push notifications.");
            return false;
        }
        if (!vapidPublicKey) {
            setError("Push notifications are not configured for this site yet.");
            return false;
        }

        try {
            // Permission prompts must be initiated directly by the user's click.
            const nextPermission = await Notification.requestPermission();
            setPermission(nextPermission);
            if (nextPermission !== "granted") {
                setError(nextPermission === "denied"
                    ? "Notifications are blocked. Allow them in your browser's site settings."
                    : "Notification permission was not granted.");
                return false;
            }

            const registration = await navigator.serviceWorker.ready;
            const subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: decodeVapidKey(vapidPublicKey),
            });
            setIsSubscribed(true);
            await saveSubscription(subscription, user?.id);
            setError("");
            return true;
        } catch (subscribeError) {
            setError(`Unable to enable notifications: ${getFriendlyError(subscribeError)}`);
            return false;
        }
    }, [user?.id]);

    const unsubscribe = useCallback(async () => {
        if (!isSupported) return false;
        try {
            const registration = await navigator.serviceWorker.getRegistration("/");
            const subscription = await registration?.pushManager.getSubscription();
            if (subscription) {
                const { error: deleteError } = await supabase
                    .from("push_subscriptions")
                    .delete()
                    .eq("endpoint", subscription.endpoint);
                if (deleteError) throw deleteError;
                await subscription.unsubscribe();
            }
            setIsSubscribed(false);
            setError("");
            return true;
        } catch (unsubscribeError) {
            setError(`Unable to disable notifications: ${getFriendlyError(unsubscribeError)}`);
            return false;
        }
    }, []);

    return { isSupported, permission, isSubscribed, error, subscribe, unsubscribe };
}
