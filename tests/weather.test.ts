import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const before = "2024-11-03T04:00:00Z";
const seconds = (iso: string) => Date.parse(iso) / 1000;
const payload = (times: string[], visibility: unknown[]) => Response.json({
  timezone: "America/New_York",
  hourly: { time: times.map(seconds), visibility },
});

describe("Open-Meteo weather matching", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(before));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([false, true])("matches each minute independently with one fetch (reverse=%s)", async (reverse) => {
    const fetchMock = vi.fn().mockResolvedValue(payload(
      ["2024-11-03T18:00:00Z", "2024-11-03T19:00:00Z"], [1830, 580],
    ));
    vi.stubGlobal("fetch", fetchMock);
    const { resolveWeatherForSamples } = await import("@/lib/weather");
    const inputs = [
      { coordinate: { lat: 42.001, lon: -83.999 }, etaUtc: "2024-11-03T18:05:00Z" },
      { coordinate: { lat: 42.002, lon: -83.998 }, etaUtc: "2024-11-03T18:55:00Z" },
    ];
    const actual = await resolveWeatherForSamples(reverse ? [...inputs].reverse() : inputs);
    expect((reverse ? [...actual].reverse() : actual).map(({ weather }) =>
      [weather.matchedHourUtc, weather.matchDistanceMinutes, weather.visibilityKm],
    )).toEqual([
      ["2024-11-03T18:00:00.000Z", 5, 1.83],
      ["2024-11-03T19:00:00.000Z", 5, 0.58],
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps both repeated local hours distinct and breaks an exact tie toward the earlier hour", async () => {
    const fetchMock = vi.fn().mockResolvedValue(payload(
      ["2024-11-03T06:00:00Z", "2024-11-03T05:00:00Z"], [200, 500],
    ));
    vi.stubGlobal("fetch", fetchMock);
    const { resolveWeatherForSamples } = await import("@/lib/weather");
    const actual = await resolveWeatherForSamples(
      ["2024-11-03T05:00:00Z", "2024-11-03T05:30:00Z", "2024-11-03T06:00:00Z"].map(
        (etaUtc) => ({ coordinate: { lat: 42, lon: -83 }, etaUtc }),
      ),
    );
    expect(actual.map(({ weather }) => weather.visibilityKm)).toEqual([0.5, 0.5, 0.2]);
    expect(actual[2].pointTimeZone).toBe("America/New_York");
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.searchParams.get("timeformat")).toBe("unixtime");
    expect(url.searchParams.get("timezone")).toBe("auto");
  });

  it("requests enough forecast days for a later departure and its latest window", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => payload(
      ["2024-11-10T19:00:00Z"], [1800],
    ));
    vi.stubGlobal("fetch", fetchMock);
    const { resolveWeatherForSamples } = await import("@/lib/weather");
    const coordinate = { lat: 42, lon: -83 };
    const [match] = await resolveWeatherForSamples([{ coordinate, etaUtc: "2024-11-10T19:05:00Z" }]);
    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get("forecast_days")).toBe("10");
    expect(match.weather.visibilityKm).toBe(1.8);
    await resolveWeatherForSamples([{ coordinate, etaUtc: "2024-12-10T19:05:00Z" }]);
    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get("forecast_days")).toBe("16");
  });

  it("keeps working locations when one fails and retries the failed bucket on the next analysis", async () => {
    const time = "2024-11-03T19:00:00Z";
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(payload([time], [1800]))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(payload([time], [400]));
    vi.stubGlobal("fetch", fetchMock);
    const { resolveWeatherForSamples } = await import("@/lib/weather");
    const inputs = [-83, -84].map((lon) => ({ coordinate: { lat: 42, lon }, etaUtc: time }));
    const initial = await resolveWeatherForSamples(inputs);
    expect(initial.map(({ weather }) => weather.source)).toEqual(["exact", "unavailable"]);
    expect(initial[1].weather.visibilityKm).toBeNull();
    const later = await resolveWeatherForSamples(inputs);
    expect(later.map(({ weather }) => weather.visibilityKm)).toEqual([1.8, 0.4]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does not label corrupt, missing, or out-of-range rows as covered", async () => {
    const time = "2024-11-03T19:00:00Z";
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      timezone: "Invalid/timezone",
      hourly: {
        time: [seconds(time), null, seconds("2024-11-03T22:00:00Z")],
        visibility: [null, 500, 200],
        wind_gusts_10m: [10], // Length mismatch: cannot align.
        snowfall: [-1, 0, 0],
        is_day: [1, 1, 0],
      },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const { resolveWeatherForSamples } = await import("@/lib/weather");
    const actual = await resolveWeatherForSamples(
      [time, "2024-11-03T22:00:00Z", "2024-11-04T03:00:00Z"].map(
        (etaUtc) => ({ coordinate: { lat: 42, lon: -83 }, etaUtc }),
      ),
    );
    expect(actual.map(({ weather }) => weather.source)).toEqual(["unavailable", "exact", "unavailable"]);
    expect(actual[1].pointTimeZone).toBe("UTC");
    expect(actual[1].weather).toMatchObject({ windGustKph: null, visibilityKm: 0.2, isDay: false });
  });
});
