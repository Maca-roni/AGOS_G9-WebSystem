import { API_URL } from "../config/api";
import { supabase } from "../lib/supabaseClient";

export async function sendPushNotification(payload) {
    const {
        data: { session },
        error: sessionError,
    } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session?.access_token) throw new Error("An authenticated administrator is required.");

    const response = await fetch(`${API_URL}/api/push/send`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify(payload),
    });
    const result = await response.json().catch(() => ({}));
    if (response.status === 404 || response.status === 405) {
        throw new Error(
            "The server doesn't have the push endpoint (/api/push/send). The deployed server is likely out of date; redeploy the server/ folder.",
        );
    }
    if (!response.ok) throw new Error(result.error || "Unable to send the push notification.");
    return result;
}
