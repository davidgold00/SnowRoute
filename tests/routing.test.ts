import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const path = "_p~iF~ps|U_ulLnnqC_mqNvxq`@";
const stops = [{ lat: 38.5, lon: -120.2 }, { lat: 43.252, lon: -126.453 }];

describe("ORS provider handling", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("ORS_API_KEY", "test-placeholder-not-a-key");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("accepts valid directions, converts units, keeps stop order, and caches the result", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      routes: [{ geometry: path, summary: { distance: 5000, duration: 600 } }],
    }));
    vi.stubGlobal("fetch", fetchMock);
    const { getRouteDirections } = await import("@/lib/routing");
    expect(await getRouteDirections(stops)).toEqual({
      encodedPolyline: path,
      distanceKm: 5,
      durationMinutes: 10,
    });
    expect(await getRouteDirections(stops)).toMatchObject({ distanceKm: 5 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.heigit.org/openrouteservice/v2/directions/driving-car/json",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "test-placeholder-not-a-key" }),
      }),
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).coordinates).toEqual([
      [-120.2, 38.5], [-126.453, 43.252],
    ]);
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("rejects coordinates and limits before making a routing request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { getRouteDirections } = await import("@/lib/routing");
    await expect(getRouteDirections([{ lat: 92, lon: 0 }, stops[0]])).rejects.toThrow(/valid latitude/);
    await expect(getRouteDirections(Array(51).fill(stops[0]))).rejects.toThrow(/more stops/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses malformed geometry, invalid summaries, and raw provider error text", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ routes: [{ geometry: "@", summary: { distance: 5, duration: 6 } }] }))
      .mockResolvedValueOnce(Response.json({ routes: [{ geometry: path, summary: { distance: 5, duration: -6 } }] }))
      .mockResolvedValueOnce(Response.json({ error: { code: 2010, message: "PRIVATE UPSTREAM MESSAGE" } }, { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    const { getRouteDirections } = await import("@/lib/routing");
    await expect(getRouteDirections(stops)).rejects.toThrow("valid drivable path");
    await expect(getRouteDirections(stops)).rejects.toThrow("unexpected response");
    await expect(getRouteDirections(stops)).rejects.toThrow(/^No drivable route was found/);
  });

  it("filters corrupt features and preserves non-ASCII locations and longitude sign", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ features: [
      null,
      { geometry: { coordinates: [181, 42] }, properties: { label: "Invalid" } },
      { geometry: { coordinates: [-73.57, 45.5] }, properties: { name: " Montréal ", locality: "Montréal", region: 42, country: "Canada" } },
    ] }));
    vi.stubGlobal("fetch", fetchMock);
    const { geocodeLocation } = await import("@/lib/routing");
    const expected = [{ id: "montréal,-canada-45.5--73.57", label: "Montréal, Canada", lat: 45.5, lon: -73.57, country: "Canada", region: "Montréal" }];
    expect(await geocodeLocation(" Montréal ")).toEqual(expected);
    expect(await geocodeLocation("montréal")).toEqual(expected);
    const [searchUrl, options] = fetchMock.mock.calls[0];
    const url = new URL(searchUrl);
    expect(url.origin + url.pathname).toBe("https://api.heigit.org/pelias/v1/search");
    expect(Object.fromEntries(url.searchParams)).toEqual({ text: "Montréal", size: "5" });
    expect(options.headers.Authorization).toBe("test-placeholder-not-a-key");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not cache provider failures as no results or disclose a fetch error URL", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error("https://example.test?api_key=test-placeholder-not-a-key"))
      .mockResolvedValueOnce(Response.json({ features: "invalid" }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ features: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const { geocodeLocation } = await import("@/lib/routing");
    await expect(geocodeLocation("London")).rejects.toThrow(/^Geocoding provider is unreachable or timed out\. Try again shortly\.$/);
    await expect(geocodeLocation("London")).rejects.toThrow(/unexpected response/);
    await expect(geocodeLocation("London")).rejects.toThrow(/request limit reached/);
    await expect(geocodeLocation("London")).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
