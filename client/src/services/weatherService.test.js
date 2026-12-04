import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getHomeWeather, getWeather } from "./weatherService";

function createStorage() {
    const store = new Map();
    return {
        getItem: (key) => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => store.set(key, String(value)),
        clear: () => store.clear(),
    };
}

describe("weatherService", () => {
    beforeEach(() => {
        vi.stubGlobal("sessionStorage", createStorage());
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-04T12:00:00Z"));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("fetches weather only from the backend API and preserves partial flag", async () => {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                partial: true,
                pastHours: 2,
                source: "met.no",
                hourly: {
                    time: ["2026-12-04T18:00", "2026-12-04T19:00", "2026-12-04T20:00"],
                    precipitation: [1, 2, 5],
                },
            }),
        });
        vi.stubGlobal("fetch", fetchMock);

        const weather = await getWeather();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/weather\/hourly$/);
        expect(weather.partial).toBe(true);
        expect(weather.total24h).toBe(3);
        expect(weather.peakRainfall).toBe(5);
    });

    it("does not fall back to Open-Meteo on 404/503 and throttles retries for 10 minutes", async () => {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: false,
            status: 404,
        });
        vi.stubGlobal("fetch", fetchMock);

        await expect(getHomeWeather()).rejects.toThrow("Weather data temporarily unavailable");
        await expect(getHomeWeather()).rejects.toThrow("Weather data temporarily unavailable");
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/weather\/current$/);

        vi.advanceTimersByTime(11 * 60 * 1000);
        fetchMock.mockResolvedValueOnce({
            ok: true,
            status: 200,
            json: async () => ({
                current: {
                    temperature_2m: 28,
                    relative_humidity_2m: 80,
                    precipitation: 0.5,
                    weather_code: 61,
                    wind_speed_10m: 12,
                },
                hourly: {
                    precipitation_probability: [60],
                },
            }),
        });

        const homeWeather = await getHomeWeather();
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(homeWeather.temperature).toBe("28°C");
        expect(homeWeather.condition).toBe("Light rain");
    });

    it("serves stale sessionStorage cache when backend returns 503", async () => {
        sessionStorage.setItem(
            "agos:om:map",
            JSON.stringify({
                savedAt: Date.now() - 20 * 60 * 1000,
                data: {
                    hourly: {
                        precipitation: [1.5, 2.5],
                    },
                },
            }),
        );
        const fetchMock = vi.fn().mockResolvedValue({
            ok: false,
            status: 503,
        });
        vi.stubGlobal("fetch", fetchMock);

        const weather = await getWeather();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(weather.stale).toBe(true);
        expect(weather.total24h).toBe(4);
    });
});
