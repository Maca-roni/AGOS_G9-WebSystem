import { supabase } from "../lib/supabaseClient";

const HOTLINES_CACHE_KEY = "agos:hotlines";
let hotlinesStale = false;

export function isHotlinesStale() {
    return hotlinesStale;
}

export function mapActiveHotlineRow(item) {
    return {
        id: item.id,
        name: item.name,
        label: item.name,
        number: item.number,
        category: item.category || "",
        active: item.active,
    };
}

export function mapEvacuationCenterRow(item) {
    const latitude = item.latitude == null ? null : Number(item.latitude);
    const longitude = item.longitude == null ? null : Number(item.longitude);
    return {
        id: item.id,
        name: item.name,
        address: item.address,
        latitude,
        longitude,
        position: latitude == null || longitude == null ? null : [latitude, longitude],
        capacity: item.capacity == null ? null : Number(item.capacity),
        occupied: item.occupied == null ? null : Number(item.occupied),
        status: item.status,
        type: "Evacuation center",
    };
}

export async function listActiveHotlines() {
    try {
        const { data, error } = await supabase
            .from("hotlines")
            .select("id, name, number, category, active")
            .eq("active", true)
            .order("name");

        if (error) throw error;

        const hotlines = (data || []).map(mapActiveHotlineRow);
        hotlinesStale = false;
        try {
            localStorage.setItem(
                HOTLINES_CACHE_KEY,
                JSON.stringify({ savedAt: Date.now(), data: hotlines }),
            );
        } catch (storageError) {
            console.warn("Unable to save the hotline directory locally.", storageError);
        }
        return hotlines;
    } catch (error) {
        try {
            const saved = localStorage.getItem(HOTLINES_CACHE_KEY);
            const cached = saved ? JSON.parse(saved) : null;
            if (cached && Array.isArray(cached.data)) {
                hotlinesStale = true;
                return cached.data;
            }
        } catch (cacheError) {
            console.warn("Unable to read the saved hotline directory.", cacheError);
        }

        hotlinesStale = false;
        throw error;
    }
}

export async function listOpenEvacuationCenters() {
    const { data, error } = await supabase
        .from("evacuation_centers")
        .select("id, name, address, latitude, longitude, capacity, occupied, status")
        .eq("status", "open")
        .not("latitude", "is", null)
        .not("longitude", "is", null)
        .order("name");

    if (error) throw error;

    return (data || []).map(mapEvacuationCenterRow);
}

export function hasEvacuationCenterSpace(center) {
    return center.status === "open" &&
        Number.isFinite(center.capacity) &&
        Number.isFinite(center.occupied) &&
        center.capacity > 0 &&
        center.occupied < center.capacity;
}

export function subscribeToPublicResourceChanges(
    onChange,
    { hotlines = true, evacuationCenters = true } = {},
) {
    const channelName = `public-resource-directories-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let channel = supabase.channel(channelName);
    if (hotlines) {
        channel = channel.on(
            "postgres_changes",
            { event: "*", schema: "public", table: "hotlines" },
            onChange,
        );
    }
    if (evacuationCenters) {
        channel = channel.on(
            "postgres_changes",
            { event: "*", schema: "public", table: "evacuation_centers" },
            onChange,
        );
    }
    channel.subscribe();

    return () => {
        supabase.removeChannel(channel);
    };
}
