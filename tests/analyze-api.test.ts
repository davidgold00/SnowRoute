import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/analyze/route";
import { getRouteDirections } from "@/lib/routing";
import { resolveWeatherForSamples } from "@/lib/weather";

vi.mock("@/lib/routing", () => ({ getRouteDirections: vi.fn() }));
vi.mock("@/lib/weather", () => ({ resolveWeatherForSamples: vi.fn() }));

const baseTime = () => new Date(Date.now() + 90 * 60_000).toISOString();
const route = () => ({
  origin: { label: "A", lat: 38.5, lon: -120.2 },
  destination: { label: "B", lat: 43.252, lon: -126.453 },
  waypoints: [{ label: "Via", lat: 40.7, lon: -120.95 }],
  departureTimeUtc: baseTime(),
  clientTimeZone: "America/Toronto",
  maxDelayMinutes: 120,
});

function request(body: unknown) {
  return new Request("http://localhost/api/analyze", { method: "POST", body: JSON.stringify(body) });
}

describe("route analysis endpoint", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getRouteDirections).mockResolvedValue({
      encodedPolyline: "_p~iF~ps|U_ulLnnqC_mqNvxq`@", durationMinutes: 48, distanceKm: 100,
    });
    vi.mocked(resolveWeatherForSamples).mockImplementation(async (points) =>
      points.map((point, index) => {
        const offsetMinutes = (Date.parse(point.etaUtc) - Date.parse(points[0].etaUtc)) / 60_000;
        return {
          pointTimeZone: "America/Los_Angeles", weather: {
            temperatureC: -1, precipitationMm: 0, snowfallCm: 0, windSpeedKph: 5, windGustKph: 8,
            visibilityKm: offsetMinutes < 60 ? 0.5 : 6, weatherCode: 0, isDay: true,
            condition: "Clear", summary: "Mocked forecast", source: "exact", matchDistanceMinutes: 10,
            matchedHourUtc: new Date(Math.floor(Date.parse(points[index].etaUtc) / 3_600_000) * 3_600_000).toISOString(),
          },
        };
      }),
    );
  });

  it("keeps route geometry and ordering fixed with one forecast call for all windows", async () => {
    const routeInput = route();
    const response = await POST(request(routeInput));
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(getRouteDirections).toHaveBeenCalledWith([routeInput.origin, routeInput.waypoints[0], routeInput.destination]);
    expect(resolveWeatherForSamples).toHaveBeenCalledTimes(1);
    expect(result.departureWindows.map((window: { offsetMinutes: number }) => window.offsetMinutes)).toEqual([0, 60, 120]);
    const [baseline, afterHour] = result.departureWindows;
    expect(baseline.samples[0].coordinate).toEqual(afterHour.samples[0].coordinate);
    expect(afterHour.samples.length).toBe(baseline.samples.length);
    expect(Date.parse(afterHour.samples.at(-1).etaUtc) - Date.parse(baseline.samples.at(-1).etaUtc)).toBe(3_600_000);
    expect(baseline.lowVisibilityCheckpoints).toBeGreaterThan(afterHour.lowVisibilityCheckpoints);
    expect(result.departureComparison).toEqual({ status: "complete" });
  });

  it("returns only the planned trip with zero allowed wait", async () => {
    const response = await POST(request({ ...route(), maxDelayMinutes: 0 }));
    const result = await response.json();
    expect(result.departureWindows).toHaveLength(1);
    expect(result.departureComparison.status).toBe("single-window");
  });

  it("rejects malformed JSON, invalid zones, invalid delay and a window beyond the horizon", async () => {
    const invalidBody = new Request("http://localhost/api/analyze", { method: "POST", body: "{" });
    const responses = await Promise.all([
      POST(invalidBody),
      POST(request({ ...route(), clientTimeZone: "Mars/OlympusMons" })),
      POST(request({ ...route(), maxDelayMinutes: 90 })),
      POST(request({ ...route(), departureTimeUtc: new Date(Date.now() + 15 * 86_400_000 - 60_000).toISOString() })),
    ]);
    expect(responses.map((response) => response.status)).toEqual([400, 400, 400, 400]);
    expect(getRouteDirections).not.toHaveBeenCalled();
  });

  it("does not leak unexpected provider errors", async () => {
    vi.mocked(getRouteDirections).mockRejectedValue(new Error("unexpected test-only private detail"));
    const response = await POST(request(route()));
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("private detail");
  });
});
