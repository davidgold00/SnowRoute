import { describe, expect, it } from "vitest";
import { checkDepartureCoverage, LOW_VISIBILITY_KM, summarizeVisibility } from "@/lib/departures";
import { parseCoordinateStop } from "@/lib/location-coordinates";
import { sampleRoute } from "@/lib/sampling";
import type { DelayMinutes } from "@/lib/types";

const window = (offsetMinutes: DelayMinutes, lowVisibilityCheckpoints: number, coveredCheckpoints = 12) => ({
  offsetMinutes, departureTimeUtc: "2026-12-10T16:00:00Z", lowVisibilityCheckpoints,
  coveredCheckpoints, totalCheckpoints: 12,
});

describe("departure comparison", () => {
  it("reports complete coverage without ranking departure windows", () => {
    expect(checkDepartureCoverage([window(0, 5), window(60, 2), window(120, 2)]))
      .toEqual({ status: "complete" });
  });
  it("flags partial coverage even if a window reports zero low-visibility counts", () => {
    expect(checkDepartureCoverage([window(0, 5), window(60, 0, 11), window(120, 2)]))
      .toEqual({ status: "incomplete" });
  });
  it("separates a single window without implying a comparison", () => {
    expect(checkDepartureCoverage([window(0, 2)])).toEqual({ status: "single-window" });
  });
  it("counts the strict 1 mile threshold and rejects missing or distant data", () => {
    const point = (visibilityKm: number | null, matchDistanceMinutes = 0) => ({
      visibilityKm, matchDistanceMinutes, source: "exact" as const,
    });
    expect(summarizeVisibility([point(0), point(LOW_VISIBILITY_KM, 30), point(1.6),
      point(null), point(0, 31), point(-1), point(NaN)])).toEqual({
      coveredCheckpoints: 3, lowVisibilityCheckpoints: 2, totalCheckpoints: 7,
    });
  });
});

describe("route edge cases", () => {
  it("uses the short path over the international date line", () => {
    const samples = sampleRoute({ coordinates: [{ lat: 52, lon: 179 }, { lat: 52, lon: -179 }],
      durationMinutes: 140, departureTimeUtc: "2026-12-01T12:00:00Z" });
    expect(samples.every((point) => Math.abs(point.coordinate.lon) >= 179)).toBe(true);
    expect(samples.at(-1)?.etaUtc).toBe("2026-12-01T14:20:00.000Z");
  });
  it("accepts explicit coordinates and rejects invalid or ambiguous input", () => {
    expect(parseCoordinateStop(" 43.5, -79.2 ")).toMatchObject({ lat: 43.5, lon: -79.2 });
    expect(parseCoordinateStop("91, 1")).toBeNull();
    expect(parseCoordinateStop("43.5 -79.2")).toBeNull();
  });
});
