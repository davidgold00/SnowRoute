import { RiskPill } from "@/components/status-pill";
import type { RouteSample } from "@/lib/types";

function formatValue(value: number | null, suffix: string, digits = 0) {
  return value === null ? "Unavailable" : `${value.toFixed(digits)} ${suffix}`;
}

export function SegmentTable({ samples, activeSampleId, onSelectSample }: {
  samples: RouteSample[];
  activeSampleId: string | null;
  onSelectSample: (sampleId: string) => void;
}) {
  return (
    <section className="trip-checkpoints" aria-labelledby="checkpoint-forecasts">
      <h2 id="checkpoint-forecasts">Checkpoint forecasts</h2>
      <p className="field-note">Select an arrival time to highlight its checkpoint on the map.</p>
      <ul className="trip-checkpoint-list" aria-label="Checkpoints in driving order">
        {samples.map((sample) => {
          const selected = activeSampleId === sample.id;
          const incomplete = sample.weather.source === "unavailable" ||
            sample.weather.visibilityKm === null || sample.weather.snowfallCm === null;
          return (
            <li key={sample.id} className={selected ? "current-checkpoint" : undefined}>
              <div>
                <button type="button" className="text-action" aria-pressed={selected}
                  onClick={() => onSelectSample(sample.id)}>{sample.etaDisplay}</button>
                <p className="field-note">{sample.pointTimeZone} · {sample.distanceKm.toFixed(1)} km</p>
              </div>
              <div>
                <strong>{sample.weather.condition}</strong>
                <p className="field-note">
                  Visibility {formatValue(sample.weather.visibilityKm, "km", 1)} ·
                  {" "}Snowfall {formatValue(sample.weather.snowfallCm, "cm", 1)} ·
                  {" "}Gust {formatValue(sample.weather.windGustKph, "kph")}
                </p>
                {sample.explanationFactors[0] && <p className="field-note">{sample.explanationFactors[0]}</p>}
              </div>
              <div className="checkpoint-hazard">
                {incomplete ? "Incomplete forecast" : <><strong>{sample.score}</strong> <RiskPill label={sample.label} /></>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
