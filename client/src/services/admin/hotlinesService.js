import { supabase } from "../../lib/supabaseClient";
import { recordAudit } from "./auditService";
import { assertResourceDirectoryAdmin } from "./resourceDirectoryAccess";

export function mapHotlineRow(row) {
    return {
        id: row.id,
        name: row.name,
        number: row.number,
        category: row.category || "",
        active: Boolean(row.active),
        updatedAt: row.updated_at,
    };
}

export function validateHotline(values) {
    const name = String(values.name || "").trim();
    const number = String(values.number || "").trim();
    const category = String(values.category || "").trim();

    if (!name || !number) {
        throw new Error("Agency name and phone number are required.");
    }
    if (name.length > 150 || category.length > 100) {
        throw new Error("Agency name must be at most 150 characters and category at most 100.");
    }
    if (!/^(?=.*\d)[+()0-9][0-9\s()./-]{2,39}$/.test(number)) {
        throw new Error("Enter a valid phone number using digits and common phone punctuation.");
    }
    if (typeof values.active !== "undefined" && typeof values.active !== "boolean") {
        throw new Error("Hotline active status must be enabled or disabled.");
    }

    return { name, number, category, active: values.active !== false };
}

export async function listHotlines() {
    await assertResourceDirectoryAdmin();
    const { data, error } = await supabase
        .from("hotlines")
        .select("id, name, number, category, active, updated_at")
        .order("name");

    if (error) throw error;
    return (data || []).map(mapHotlineRow);
}

export async function saveHotline(values) {
    const user = await assertResourceDirectoryAdmin();
    const payload = validateHotline(values);
    if (!values.id) payload.created_by = user.id;
    const query = values.id
        ? supabase.from("hotlines").update(payload).eq("id", values.id)
        : supabase.from("hotlines").insert(payload);
    const { data, error } = await query
        .select("id, name, number, category, active, updated_at")
        .single();

    if (error) throw error;

    await recordAudit(
        values.id ? "update_hotline" : "create_hotline",
        "hotline",
        data.id,
        { name: data.name, active: data.active },
    );
    return mapHotlineRow(data);
}

export async function deleteHotline(id) {
    await assertResourceDirectoryAdmin();
    if (!id) throw new Error("A hotline ID is required.");

    const { data, error } = await supabase
        .from("hotlines")
        .delete()
        .eq("id", id)
        .select("id, name")
        .single();

    if (error) throw error;
    await recordAudit("delete_hotline", "hotline", data.id, { name: data.name });
}
