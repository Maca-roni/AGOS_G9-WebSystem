import { supabase } from "../../lib/supabaseClient";
import { recordAudit } from "./auditService";
import { assertResourceDirectoryAdmin } from "./resourceDirectoryAccess";

export function mapCenterRow(row) {
    const latitude = row.latitude == null ? null : Number(row.latitude);
    const longitude = row.longitude == null ? null : Number(row.longitude);
    return {
        id: row.id,
        name: row.name,
        address: row.address,
        latitude,
        longitude,
        position: latitude == null || longitude == null ? null : [latitude, longitude],
        capacity: row.capacity == null ? null : Number(row.capacity),
        occupied: row.occupied == null ? null : Number(row.occupied),
        status: row.status,
        type: "Evacuation center",
        updatedAt: row.updated_at,
    };
}

export function validateEvacuationCenter(values) {
    const name = String(values.name || "").trim();
    const address = String(values.address || "").trim();
    const latitudeInput = String(values.latitude ?? "").trim();
    const longitudeInput = String(values.longitude ?? "").trim();
    const capacityInput = String(values.capacity ?? "").trim();
    const occupiedInput = String(values.occupied ?? "").trim();
    const latitude = Number(values.latitude);
    const longitude = Number(values.longitude);
    const capacity = Number(values.capacity);
    const occupied = Number(values.occupied);
    const status = values.status;

    if (!name || !address) {
        throw new Error("Center name and address are required.");
    }
    if (name.length > 150 || address.length > 300) {
        throw new Error("Center name must be at most 150 characters and address at most 300.");
    }
    if (!latitudeInput || !Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
        throw new Error("Enter a valid latitude between -90 and 90.");
    }
    if (!longitudeInput || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        throw new Error("Enter a valid longitude between -180 and 180.");
    }
    if (!capacityInput || !Number.isInteger(capacity) || capacity < 1) {
        throw new Error("Capacity must be a positive whole number.");
    }
    if (!occupiedInput || !Number.isInteger(occupied) || occupied < 0 || occupied > capacity) {
        throw new Error("Occupancy must be a whole number between zero and capacity.");
    }
    if (!["open", "closed"].includes(status)) {
        throw new Error("Choose whether the center is open or closed.");
    }

    return { name, address, latitude, longitude, capacity, occupied, status };
}

export async function listEvacuationCenters() {
    await assertResourceDirectoryAdmin();
    const { data, error } = await supabase
        .from("evacuation_centers")
        .select("id, name, address, latitude, longitude, capacity, occupied, status, updated_at")
        .order("name");

    if (error) throw error;
    return (data || []).map(mapCenterRow);
}

export async function saveEvacuationCenter(values) {
    const user = await assertResourceDirectoryAdmin();
    const payload = validateEvacuationCenter(values);
    if (!values.id) payload.created_by = user.id;
    const query = values.id
        ? supabase.from("evacuation_centers").update(payload).eq("id", values.id)
        : supabase.from("evacuation_centers").insert(payload);
    const { data, error } = await query
        .select("id, name, address, latitude, longitude, capacity, occupied, status, updated_at")
        .single();

    if (error) throw error;

    await recordAudit(
        values.id ? "update_center" : "create_center",
        "evacuation_center",
        data.id,
        { name: data.name, status: data.status },
    );
    return mapCenterRow(data);
}

export async function deleteEvacuationCenter(id) {
    await assertResourceDirectoryAdmin();
    if (!id) throw new Error("An evacuation center ID is required.");

    const { data, error } = await supabase
        .from("evacuation_centers")
        .delete()
        .eq("id", id)
        .select("id, name")
        .single();

    if (error) throw error;
    await recordAudit(
        "delete_center",
        "evacuation_center",
        data.id,
        { name: data.name },
    );
}
