import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DepartureComparison } from "@/components/departure-comparison";
import type { DepartureStatistics } from "@/lib/types";

const baseline: DepartureStatistics = {
  offsetMinutes: 0, departureTimeUtc: "2026-12-10T16:00:00Z",
  lowVisibilityCheckpoints: 4, coveredCheckpoints: 12, totalCheckpoints: 12,
};
const later: DepartureStatistics = {
  ...baseline, offsetMinutes: 60, departureTimeUtc: "2026-12-10T17:00:00Z", lowVisibilityCheckpoints: 0,
};

describe("departure comparison panel", () => {
  it("keeps the planned departure selected even if waiting has a smaller count", () => {
    const markup = renderToStaticMarkup(createElement(DepartureComparison, {
      analysis: { departureWindows: [baseline, later], departureComparison: { status: "complete" } },
      selected: 0, timeZone: "America/Toronto", onSelect: () => {},
    }));
    expect(markup).toMatch(/aria-pressed="true"[^>]*>.*?Planned departure/);
    expect(markup).toContain("does not recommend a departure time");
    expect(markup).not.toContain("fewer forecast low-visibility checkpoints");
  });

  it("warns against directly comparing unequal coverage", () => {
    const markup = renderToStaticMarkup(createElement(DepartureComparison, {
      analysis: { departureWindows: [baseline, { ...later, coveredCheckpoints: 4 }],
        departureComparison: { status: "incomplete" } },
      selected: 0, timeZone: "America/Toronto", onSelect: () => {},
    }));
    expect(markup).toContain("Coverage differs or is incomplete.");
  });
});
