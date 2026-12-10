import type { DepartureComparison, DepartureStatistics, NormalizedWeatherSnapshot } from "@/lib/types";

export const LOW_VISIBILITY_KM = 1.609344;
export const DEPARTURE_OFFSETS = [0, 60, 120] as const;
export const MAX_VISIBILITY_MATCH_MINUTES = 30;

type VisibilityForecast = Pick<NormalizedWeatherSnapshot, "visibilityKm" | "matchDistanceMinutes" | "source">;

export function summarizeVisibility(weather: VisibilityForecast[]) {
  let coveredCheckpoints = 0;
  let lowVisibilityCheckpoints = 0;
  for (const { visibilityKm, matchDistanceMinutes, source } of weather) {
    if (source !== "exact" || matchDistanceMinutes === null ||
        !Number.isFinite(matchDistanceMinutes) || matchDistanceMinutes < 0 ||
        matchDistanceMinutes > MAX_VISIBILITY_MATCH_MINUTES ||
        visibilityKm === null || !Number.isFinite(visibilityKm) || visibilityKm < 0) continue;
    coveredCheckpoints++;
    if (visibilityKm < LOW_VISIBILITY_KM) lowVisibilityCheckpoints++;
  }
  return { coveredCheckpoints, lowVisibilityCheckpoints, totalCheckpoints: weather.length };
}

export function compareDepartures(windows: DepartureStatistics[]): DepartureComparison {
  const [baseline] = windows;
  if (windows.length < 2) return { status: "single-window", bestOffsetMinutes: null };
  if (windows.some((window) => window.totalCheckpoints === 0 ||
      window.totalCheckpoints !== baseline.totalCheckpoints ||
      window.coveredCheckpoints !== window.totalCheckpoints)) {
    return { status: "incomplete", bestOffsetMinutes: null };
  }
  const best = windows.reduce((a, b) =>
    b.lowVisibilityCheckpoints < a.lowVisibilityCheckpoints ||
    (b.lowVisibilityCheckpoints === a.lowVisibilityCheckpoints && b.offsetMinutes < a.offsetMinutes) ? b : a,
  );
  return best.lowVisibilityCheckpoints < baseline.lowVisibilityCheckpoints
    ? { status: "lower-count", bestOffsetMinutes: best.offsetMinutes }
    : { status: "no-improvement", bestOffsetMinutes: null };
}
