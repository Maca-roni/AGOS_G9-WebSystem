import { supabase } from "../../lib/supabaseClient";

const ADMIN_ROLES = new Set(["admin", "administrator", "super_admin"]);

export async function assertResourceDirectoryAdmin() {
    const {
        data: { user },
        error: userError,
    } = await supabase.auth.getUser();

    if (userError) throw userError;
    if (!user) throw new Error("An authenticated administrator is required.");

    const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .single();

    if (profileError) throw profileError;
    if (!ADMIN_ROLES.has(String(profile.role || "").toLowerCase())) {
        throw new Error("This account does not have administrator access.");
    }

    return user;
}
