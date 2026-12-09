import type { Recommendation } from "./types";

const tiers = {
  "Safe": { title: "Lower modeled weather hazard", tone: "low" },
  "Use caution": { title: "Elevated modeled weather hazard", tone: "warning" },
  "Delay recommended": { title: "High modeled weather hazard", tone: "danger" },
  "Avoid travel": { title: "Severe modeled weather hazard", tone: "danger" },
} as const satisfies Record<Recommendation, { title: string; tone: string }>;

export function forecastTier(recommendation: Recommendation, incomplete = false) {
  if (incomplete && recommendation === "Safe") {
    return { title: "Incomplete forecast coverage", tone: "warning" };
  }
  return tiers[recommendation];
}

export const forecastLimit =
  "Forecast-based estimate only. It does not verify pavement, ice, traffic, closures, or whether a route is safe. Check official alerts and current road conditions.";
