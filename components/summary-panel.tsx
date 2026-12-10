import { RiskPill } from "@/components/status-pill";
import { forecastLimit, forecastTier } from "@/lib/forecast-copy";
import type { RouteAnalysisResponse } from "@/lib/types";

function formatDuration(totalMinutes: number) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours <= 0) {
    return `${minutes}m`;
  }

  if (minutes === 0) {
    return `${hours}h`;
  }

  return `${hours}h ${minutes}m`;
}

function buildQualityNotes(analysis: RouteAnalysisResponse) {
  const notes: string[] = [];
  const quality = analysis.summary.dataQuality;

  if (quality.unmatchedSamples > 0) {
    notes.push(`${quality.unmatchedSamples} sampled points had no hourly forecast within 2 hours.`);
  }

  if (quality.fallbackMatches > 0) {
    notes.push(`${quality.fallbackMatches} sampled points used the nearest forecast hour.`);
  }

  if (quality.missingSnowfallSamples > 0) {
    notes.push(`${quality.missingSnowfallSamples} sampled points were missing snowfall values.`);
  }

  if (quality.missingVisibilitySamples > 0) {
    notes.push(`${quality.missingVisibilitySamples} sampled points were missing visibility values.`);
  }

  return notes.length > 0
    ? notes
    : ["Forecast matching was complete across the sampled route checkpoints."];
}

export function SummaryPanel({
  analysis,
}: {
  analysis: RouteAnalysisResponse;
}) {
  const worstSegment = analysis.route.segments.find(
    (segment) => segment.id === analysis.summary.worstSegmentId,
  );
  const qualityNotes = buildQualityNotes(analysis);
  const incomplete = analysis.summary.dataQuality.incompleteWeatherSamples > 0;
  const noForecast = analysis.summary.dataQuality.unmatchedSamples === analysis.samples.length;
  const tier = forecastTier(analysis.summary.recommendation, incomplete);

  return (
    <aside className="trip-summary">
      <h2>Weather summary</h2>
      <p className="summary-tier">{noForecast ? "Forecast unavailable" : tier.title}</p>
      {incomplete && <p className="trip-alert">Forecast inputs are incomplete at {analysis.summary.dataQuality.incompleteWeatherSamples} of {analysis.samples.length} checkpoints.</p>}
      {!incomplete && <p className="summary-score">{analysis.summary.overallScore}<small> / 100 modeled hazard</small></p>}
      <p className="field-note">{forecastLimit}</p>

      <div className="mt-6 space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-white">Hazard windows</p>
          <p className="text-xs uppercase tracking-[0.2em] text-slate-400">
            {analysis.hazardWindows.length} flagged
          </p>
        </div>
        {analysis.hazardWindows.length > 0 ? (
          <div className="space-y-3">
            {analysis.hazardWindows.map((window) => (
              <div
                key={window.id}
                className="rounded-xl border border-white/10 bg-white/[0.025] p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-white">
                      {window.startEtaDisplay} to {window.endEtaDisplay}
                    </p>
                    <p className="mt-1 text-xs uppercase tracking-[0.16em] text-slate-400">
                      Max score {window.maxScore}
                    </p>
                  </div>
                  <RiskPill label={window.label} />
                </div>
                <p className="mt-3 text-sm leading-6 text-slate-300">
                  {window.dominantFactors.join(" • ")}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-white/10 bg-white/[0.025] p-4 text-sm text-slate-300">
            {noForecast ? "Hazard windows unavailable." : "No high-hazard windows flagged in available forecasts."}
          </div>
        )}
      </div>

      <div className="mt-6 space-y-3">
        <details open={incomplete || undefined}>
        <summary>Forecast details</summary>
        <p className="field-note">{formatDuration(analysis.route.durationMinutes)} drive · Average score {incomplete ? "unavailable" : analysis.summary.averageScore} · Worst segment {incomplete || !worstSegment ? "unavailable" : analysis.summary.maxScore}</p>
        <div className="space-y-2">
          {qualityNotes.map((note) => (
            <div
              key={note}
              className="rounded-xl border border-white/10 bg-white/[0.025] px-4 py-3 text-sm text-slate-300"
            >
              {note}
            </div>
          ))}
        </div>
        </details>
      </div>
    </aside>
  );
}
