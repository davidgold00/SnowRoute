import { describe, expect, it } from "vitest";
import { forecastLimit, forecastTier } from "../lib/forecast-copy";

describe("forecast summary wording", () => {
  it("describes the low tier without asserting road safety", () => {
    expect(forecastTier("Safe").title).toBe("Lower modeled weather hazard");
    expect(forecastLimit).toContain("does not verify");
  });
  it("does not present missing forecasts as a reassuring low tier", () => {
    expect(forecastTier("Safe", true).title).toBe("Incomplete forecast coverage");
    expect(forecastTier("Avoid travel", true).title).toBe("Severe modeled weather hazard");
  });
});
