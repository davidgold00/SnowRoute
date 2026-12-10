"use client";

import { useEffect } from "react";
import {
  CircleMarker,
  MapContainer,
  Popup,
  Polyline,
  TileLayer,
  useMap,
} from "react-leaflet";

import { longitudeDelta } from "@/lib/sampling";
import type { Coordinate, RouteAnalysisResponse } from "@/lib/types";

function riskColor(label: string) {
  switch (label) {
    case "Low":
      return "#34d399";
    case "Moderate":
      return "#fbbf24";
    case "High":
      return "#fb923c";
    case "Severe":
      return "#f43f5e";
    default:
      return "#95d5ff";
  }
}

function routePositions(coordinates: Coordinate[]) {
  let longitude = coordinates[0]?.lon ?? 0;
  return coordinates.map((coordinate): [number, number] => {
    longitude += longitudeDelta(longitude, coordinate.lon);
    return [coordinate.lat, longitude];
  });
}

function FitBounds({ coordinates }: { coordinates: Coordinate[] }) {
  const map = useMap();

  useEffect(() => {
    if (coordinates.length) map.fitBounds(routePositions(coordinates), { padding: [36, 36], maxZoom: 13 });
  }, [coordinates, map]);

  return null;
}

export default function RouteMap({
  analysis,
  activeSampleId,
  onSelectSample,
}: {
  analysis: RouteAnalysisResponse | null;
  activeSampleId: string | null;
  onSelectSample: (sampleId: string) => void;
}) {
  if (!analysis) {
    return (
      <div className="map-shell flex min-h-[520px] items-center justify-center rounded-2xl border border-white/10 bg-[#0b1322]/80 p-10 text-center">
        <div className="max-w-md space-y-3">
          <p className="text-xs font-semibold uppercase tracking-[0.28em] text-cyan-200/70">
            Route Map
          </p>
          <h2 className="text-2xl font-semibold tracking-tight text-white">
            Weather-aware route risk, once you hit analyze
          </h2>
          <p className="text-sm leading-6 text-slate-300">
            SnowRoute will render the route geometry, color each segment by risk, and
            expose clickable checkpoints with ETA, conditions, and the drivers behind the score.
          </p>
        </div>
      </div>
    );
  }

  const routePath = routePositions(analysis.route.coordinates);
  const displayFrom = routePath[0][1];
  const position = ({ lat, lon }: Coordinate): [number, number] =>
    [lat, displayFrom + longitudeDelta(displayFrom, lon)];
  const incompleteIds = new Set(analysis.samples.filter((sample) =>
    sample.weather.source === "unavailable" || sample.weather.visibilityKm === null ||
    sample.weather.snowfallCm === null).map((sample) => sample.id));

  return (
    <div className="map-shell overflow-hidden rounded-2xl border border-white/10">
      <MapContainer
        center={routePath[0]}
        zoom={8}
        scrollWheelZoom
        className="h-[520px] w-full"
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitBounds coordinates={analysis.route.coordinates} />
        <Polyline positions={routePath} pathOptions={{ color: "#18304d", weight: 10 }} />
        {analysis.route.segments.map((segment) => (
          <Polyline
            key={segment.id}
            positions={segment.coordinates.map(position)}
            pathOptions={{
              color: incompleteIds.has(segment.fromSampleId) || incompleteIds.has(segment.toSampleId)
                ? "#94a3b8" : riskColor(segment.label),
              dashArray: incompleteIds.has(segment.fromSampleId) || incompleteIds.has(segment.toSampleId) ? "6 6" : undefined,
              weight: 7,
              opacity: 0.95,
            }}
          />
        ))}
        {analysis.samples.map((sample) => {
          const isActive = activeSampleId === sample.id;

          return (
            <CircleMarker
              key={sample.id}
              center={position(sample.coordinate)}
              radius={isActive ? 8 : 5}
              pathOptions={{
                color: "#0b1322",
                weight: 2,
                fillColor: incompleteIds.has(sample.id) ? "#94a3b8" : riskColor(sample.label),
                fillOpacity: 1,
              }}
              eventHandlers={{
                click: () => onSelectSample(sample.id),
              }}
            >
              <Popup>
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-slate-900">{sample.etaDisplay}</p>
                  <p className="text-sm text-slate-700">{sample.weather.summary}</p>
                  <p className="text-xs text-slate-500">
                    {incompleteIds.has(sample.id) ? "Incomplete forecast" : `Hazard ${sample.score} · ${sample.label}`}
                  </p>
                  <p className="text-xs text-slate-500">
                    {sample.explanationFactors.join(" • ") || (incompleteIds.has(sample.id) ? "" : "No major hazard signal detected")}
                  </p>
                </div>
              </Popup>
            </CircleMarker>
          );
        })}
      </MapContainer>
      {incompleteIds.size > 0 && <p className="px-4 py-2 text-sm text-slate-300">Gray markers or dashed sections indicate incomplete weather data.</p>}
    </div>
  );
}
