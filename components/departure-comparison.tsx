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
    <section aria-labelledby="departure-comparison-title" className="trip-windows">
      <h2 id="departure-comparison-title" className="mt-2 text-2xl font-semibold text-white">Departure windows</h2>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-300">
        Select a departure to inspect the forecast. Low visibility means below 1 mile (1.61 km). Times in {timeZone}.
      </p>
      <div role="group" aria-label="Inspect a departure window" className="mt-4 grid gap-3 sm:grid-cols-3">
        {departureWindows.map((window) => (
          <button type="button" key={window.offsetMinutes} aria-pressed={selected === window.offsetMinutes}
            onClick={() => onSelect(window.offsetMinutes)}
            className="space-y-1 rounded-xl border border-white/15 bg-white/5 p-4 text-left text-sm text-slate-300 aria-pressed:border-cyan-300 aria-pressed:bg-cyan-300/10 focus-visible:outline-2 focus-visible:outline-cyan-300">
            <span className="block font-semibold text-white">{departureLabel(window.offsetMinutes)}</span>
            <span className="block">{formatInTimeZone(window.departureTimeUtc, timeZone, "MMM d, HH:mm zzz")}</span>
            <span className="block">{window.coveredCheckpoints > 0
              ? `Low visibility at ${window.lowVisibilityCheckpoints} of ${window.coveredCheckpoints} covered checkpoints`
              : "No qualifying visibility forecast"}</span>
            <span className="block">Coverage: {window.coveredCheckpoints}/{window.totalCheckpoints}</span>
          </button>
        ))}
      </div>
      <p role="status" className={departureComparison.status === "incomplete" ? "trip-alert" : "field-note"}>
        {departureComparison.status === "incomplete"
          ? "Coverage differs or is incomplete. Don’t compare these counts directly."
          : departureComparison.status === "single-window"
            ? "Only the planned departure was requested."
            : "Visibility coverage is complete for all sampled checkpoints."}
      </p>
      <details className="mt-3 text-xs leading-5 text-slate-400">
        <summary className="cursor-pointer">Why SnowRoute does not suggest when to leave</summary>
        <p className="mt-1">SnowRoute does not recommend a departure time. In a four-storm replay, an archived forecast rule missed its 20% target. That test did not validate the live forecast or measure road conditions and closures.</p>
      </details>
    </section>
  );
}
