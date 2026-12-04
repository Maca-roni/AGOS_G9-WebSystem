import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";

const LocationContext = createContext(null);
const LOCATION_CACHE_KEY = "agos_user_location";
const LOCATION_DISMISSED_KEY = "agos_location_notice_dismissed";
const LOCATION_OPTIONS = {
    enableHighAccuracy: false,
    maximumAge: 300000,
    timeout: 10000,
};

function readCachedLocation() {
    if (typeof window === "undefined") return null;

    try {
        const cached = JSON.parse(window.sessionStorage.getItem(LOCATION_CACHE_KEY) || "null");
        if (
            !cached
            || !Number.isFinite(cached.latitude)
            || !Number.isFinite(cached.longitude)
            || !Number.isFinite(cached.accuracy)
            || cached.latitude < -90
            || cached.latitude > 90
            || cached.longitude < -180
            || cached.longitude > 180
            || cached.accuracy < 0
        ) {
            return null;
        }
        return {
            latitude: cached.latitude,
            longitude: cached.longitude,
            accuracy: cached.accuracy,
        };
    } catch (error) {
        console.warn("Unable to read the cached user location.", error);
        return null;
    }
}

function cacheLocation(coords) {
    try {
        window.sessionStorage.setItem(LOCATION_CACHE_KEY, JSON.stringify(coords));
    } catch (error) {
        console.warn("Unable to cache the user location for this session.", error);
    }
}

function clearCachedLocation() {
    try {
        window.sessionStorage.removeItem(LOCATION_CACHE_KEY);
    } catch (error) {
        console.warn("Unable to clear the cached user location.", error);
    }
}

function LocationNotice({ onDismiss, onTryAgain }) {
    return (
        <aside
            role="status"
            className="fixed left-3 right-3 top-[5.5rem] z-[1900] mx-auto flex max-w-xl flex-col gap-2 rounded-xl border border-amber-200 bg-white p-3 text-sm text-text shadow-lg sm:flex-row sm:items-center sm:justify-between md:top-[6.5rem]"
        >
            <div className="min-w-0">
                <p className="font-semibold">
                    Location is off. Turn it on to see nearby evacuation centers and flood areas
                </p>
                <p className="mt-1 text-xs text-text/70">
                    How to enable: allow location access in your browser&apos;s site settings.
                </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
                <button
                    type="button"
                    onClick={onTryAgain}
                    className="min-h-9 rounded-lg bg-primary px-3 text-xs font-semibold text-white hover:bg-secondary"
                >
                    Try again
                </button>
                <button
                    type="button"
                    onClick={onDismiss}
                    aria-label="Dismiss location message"
                    className="grid h-9 w-9 place-items-center rounded-lg text-lg text-text/60 hover:bg-slate-100"
                >
                    ×
                </button>
            </div>
        </aside>
    );
}

export function LocationProvider({ children }) {
    const { pathname } = useLocation();
    const isAdminPath = pathname === "/admin" || pathname.startsWith("/admin/");
    const isAdminPathRef = useRef(isAdminPath);
    isAdminPathRef.current = isAdminPath;

    const [coords, setCoords] = useState(null);
    const [status, setStatus] = useState("idle");
    const [isNoticeDismissed, setIsNoticeDismissed] = useState(() => {
        if (typeof window === "undefined") return false;
        try {
            return window.sessionStorage.getItem(LOCATION_DISMISSED_KEY) === "true";
        } catch (error) {
            console.warn("Unable to read the location notice preference.", error);
            return false;
        }
    });

    const coordsRef = useRef(null);
    const requestInFlightRef = useRef(false);
    const autoRequestIssuedRef = useRef(false);
    const permissionStatusRef = useRef(null);

    const updateCoords = useCallback((nextCoords) => {
        coordsRef.current = nextCoords;
        setCoords(nextCoords);
    }, []);

    const requestLocation = useCallback(() => {
        if (isAdminPathRef.current) return;
        if (typeof navigator === "undefined" || !navigator.geolocation) {
            setStatus("unavailable");
            return;
        }
        if (requestInFlightRef.current) return;

        requestInFlightRef.current = true;
        setStatus("requesting");

        try {
            navigator.geolocation.getCurrentPosition(
                (position) => {
                    requestInFlightRef.current = false;
                    const nextCoords = {
                        latitude: position.coords.latitude,
                        longitude: position.coords.longitude,
                        accuracy: position.coords.accuracy,
                    };
                    updateCoords(nextCoords);
                    cacheLocation(nextCoords);
                    setStatus("granted");
                },
                (error) => {
                    requestInFlightRef.current = false;
                    console.warn("Unable to determine user location.", error);
                    if (error.code === 1) {
                        updateCoords(null);
                        clearCachedLocation();
                        setStatus("denied");
                    } else {
                        setStatus("unavailable");
                    }
                },
                LOCATION_OPTIONS,
            );
        } catch (error) {
            requestInFlightRef.current = false;
            console.error("Unable to request user location.", error);
            setStatus("unavailable");
        }
    }, [updateCoords]);

    useEffect(() => {
        if (isAdminPath || pathname === "/") return undefined;

        let active = true;
        let permissionStatus = null;
        let previousPermissionState = "";

        const handlePermissionChange = () => {
            if (!active || !permissionStatus) return;

            const nextPermissionState = permissionStatus.state;
            if (nextPermissionState === "denied") {
                requestInFlightRef.current = false;
                updateCoords(null);
                clearCachedLocation();
                setStatus("denied");
            } else if (nextPermissionState === "prompt" && previousPermissionState === "granted") {
                requestInFlightRef.current = false;
                updateCoords(null);
                clearCachedLocation();
                setStatus("unavailable");
            } else if (
                nextPermissionState === "granted"
                && !coordsRef.current
                && !requestInFlightRef.current
            ) {
                requestLocation();
            }
            previousPermissionState = nextPermissionState;
        };

        async function initializeLocation() {
            const cachedCoords = readCachedLocation();

            if (typeof navigator === "undefined" || !navigator.geolocation) {
                if (cachedCoords) updateCoords(cachedCoords);
                setStatus(cachedCoords ? "granted" : "unavailable");
                return;
            }

            if (navigator.permissions?.query) {
                try {
                    permissionStatus = await navigator.permissions.query({ name: "geolocation" });
                } catch (error) {
                    console.warn("Unable to check geolocation permission.", error);
                }
            }

            if (!active || isAdminPathRef.current) return;

            if (permissionStatus) {
                permissionStatusRef.current = permissionStatus;
                previousPermissionState = permissionStatus.state;
                if (permissionStatus.addEventListener) {
                    permissionStatus.addEventListener("change", handlePermissionChange);
                } else {
                    permissionStatus.onchange = handlePermissionChange;
                }
            }

            if (permissionStatus?.state === "denied") {
                updateCoords(null);
                clearCachedLocation();
                setStatus("denied");
                return;
            }

            if (cachedCoords) {
                updateCoords(cachedCoords);
                setStatus("granted");
                return;
            }

            if (!autoRequestIssuedRef.current) {
                autoRequestIssuedRef.current = true;
                requestLocation();
            }
        }

        initializeLocation();

        return () => {
            active = false;
            if (permissionStatus?.removeEventListener) {
                permissionStatus.removeEventListener("change", handlePermissionChange);
            } else if (permissionStatus?.onchange === handlePermissionChange) {
                permissionStatus.onchange = null;
            }
            if (permissionStatusRef.current === permissionStatus) {
                permissionStatusRef.current = null;
            }
        };
    }, [isAdminPath, pathname, requestLocation, updateCoords]);

    useEffect(() => {
        return () => {
            permissionStatusRef.current = null;
        };
    }, []);

    function dismissNotice() {
        setIsNoticeDismissed(true);
        try {
            window.sessionStorage.setItem(LOCATION_DISMISSED_KEY, "true");
        } catch (error) {
            console.warn("Unable to save the location notice preference.", error);
        }
    }

    const value = useMemo(
        () => ({ coords, status, requestLocation }),
        [coords, status, requestLocation],
    );

    return (
        <LocationContext.Provider value={value}>
            {children}
            {!isAdminPath && !isNoticeDismissed && (status === "denied" || status === "unavailable") && (
                <LocationNotice onDismiss={dismissNotice} onTryAgain={requestLocation} />
            )}
        </LocationContext.Provider>
    );
}

export function useUserLocation() {
    const context = useContext(LocationContext);
    if (!context) throw new Error("useUserLocation must be used within a LocationProvider.");
    return context;
}
