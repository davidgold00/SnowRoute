import { formatInTimeZone } from "date-fns-tz";
import type { DelayMinutes, RouteAnalysisResponse } from "@/lib/types";

export function departureLabel(offset: DelayMinutes) {
  return offset === 0 ? "Planned departure" : `+${offset / 60}h`;
}

export function DepartureComparison({
  analysis, selected, timeZone, onSelect,
}: {
  analysis: {
    departureWindows: Pick<RouteAnalysisResponse["departureWindows"][number],
      "offsetMinutes" | "departureTimeUtc" | "coveredCheckpoints" | "lowVisibilityCheckpoints" | "totalCheckpoints">[];
    departureComparison: RouteAnalysisResponse["departureComparison"];
  };
  selected: DelayMinutes;
  timeZone: string;
  onSelect: (offset: DelayMinutes) => void;
}) {
  const { departureWindows, departureComparison } = analysis;
  return (
    <section aria-labelledby="departure-comparison-title" className="glass-panel mt-6 rounded-2xl p-5 lg:p-6">
      <p className="eyebrow">Same route and forecast inputs</p>
      <h2 id="departure-comparison-title" className="mt-2 text-2xl font-semibold text-white">Departure windows</h2>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-300">
        Weather comparison only. SnowRoute does not recommend a departure time. Select a window to inspect its forecast for visibility below 1 mile (1.61 km), snowfall, wind, and data gaps.
      </p>
      <div role="group" aria-label="Inspect a departure window" className="mt-4 grid gap-3 sm:grid-cols-3">
        {departureWindows.map((window) => (
          <button type="button" key={window.offsetMinutes} aria-pressed={selected === window.offsetMinutes}
            onClick={() => onSelect(window.offsetMinutes)}
            className="space-y-1 rounded-xl border border-white/15 bg-white/5 p-4 text-left text-sm text-slate-300 aria-pressed:border-cyan-300 aria-pressed:bg-cyan-300/10 focus-visible:outline-2 focus-visible:outline-cyan-300">
            <span className="block font-semibold text-white">{departureLabel(window.offsetMinutes)}</span>
            <span className="block">{formatInTimeZone(window.departureTimeUtc, timeZone, "MMM d, HH:mm zzz")}</span>
            <span className="block">{window.coveredCheckpoints > 0
              ? `${window.lowVisibilityCheckpoints} of ${window.coveredCheckpoints} covered below threshold`
              : "No qualifying visibility forecast"}</span>
            <span className="block">Coverage: {window.coveredCheckpoints}/{window.totalCheckpoints}</span>
          </button>
        ))}
      </div>
      <p role="status" className="mt-4 text-sm font-medium leading-6 text-cyan-100">
        {departureComparison.status === "incomplete"
          ? "Coverage differs or is incomplete. Don’t compare these counts directly."
          : departureComparison.status === "single-window"
            ? "Only the planned departure was requested."
            : "Visibility coverage is complete for the sampled checkpoints. A lower count does not mean safer roads."}
      </p>
      <details className="mt-3 text-xs leading-5 text-slate-400">
        <summary className="cursor-pointer">Why SnowRoute does not suggest when to leave</summary>
        <p className="mt-1">In a four-storm replay, an archived forecast rule missed its 20% target. That test did not validate the live forecast or measure road conditions and closures.</p>
      </details>
    </section>
  );
}
