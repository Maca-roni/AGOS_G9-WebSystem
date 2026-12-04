import { useEffect, useState } from "react";
import {
    listOpenEvacuationCenters,
    subscribeToPublicResourceChanges,
} from "../services/resourceDirectoryService";

export default function useEvacuationCenters() {
    const [centers, setCenters] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    useEffect(() => {
        let mounted = true;

        async function refresh() {
            try {
                const nextCenters = await listOpenEvacuationCenters();
                if (!mounted) return;
                setCenters(nextCenters);
                setError("");
            } catch (loadError) {
                console.error("Unable to load public evacuation centers.", loadError);
                if (mounted) {
                    setCenters([]);
                    setError("Evacuation center data is unavailable. Please try again later.");
                }
            } finally {
                if (mounted) setLoading(false);
            }
        }

        refresh();
        const unsubscribe = subscribeToPublicResourceChanges(refresh, { hotlines: false });

        return () => {
            mounted = false;
            unsubscribe();
        };
    }, []);

    return { centers, loading, error };
}
