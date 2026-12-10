"use client";

import { useEffect, useState } from "react";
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
    if (coordinates.length) map.fitBounds(routePositions(coordinates), { padding: [36, 36], maxZoom: 15, animate: false });
  }, [coordinates, map]);

  return null;
}

export default function RouteMap({
  analysis,
  activeSampleId,
  onSelectSample,
}: {
  analysis: RouteAnalysisResponse;
  activeSampleId: string | null;
  onSelectSample: (sampleId: string) => void;
}) {
  const [tileError, setTileError] = useState(false);
  const routePath = routePositions(analysis.route.coordinates);
  const displayFrom = routePath[0][1];
  const position = ({ lat, lon }: Coordinate): [number, number] =>
    [lat, displayFrom + longitudeDelta(displayFrom, lon)];
  const incompleteIds = new Set(analysis.samples.filter((sample) =>
    sample.weather.source === "unavailable" || sample.weather.visibilityKm === null ||
    sample.weather.snowfallCm === null).map((sample) => sample.id));

  const selected = analysis.samples.find((sample) => sample.id === activeSampleId) ?? analysis.samples[0];

  return (
    <div className="map-shell overflow-hidden rounded-2xl border border-white/10">
      <MapContainer
        center={routePath[0]}
        zoom={8}
        scrollWheelZoom={false}
        zoomAnimation={false} fadeAnimation={false} markerZoomAnimation={false}
        className="trip-map w-full"
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          eventHandlers={{ tileerror: () => setTileError(true) }}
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
      {tileError && <p className="trip-alert" role="status">Some map tiles are unavailable. The route and forecast checkpoints are still shown.</p>}
      <div className="trip-legend" aria-label="Modeled hazard legend">
        {["Low", "Moderate", "High", "Severe"].map((label) => <span key={label}>
          <i aria-hidden="true" style={{ background: riskColor(label) }} />{label}
        </span>)}
      </div>
      {selected && <div className="map-inspector">
        <label>Inspect checkpoint<select value={selected.id} onChange={(event) => onSelectSample(event.target.value)}>
          {analysis.samples.map((sample, index) => <option key={sample.id} value={sample.id}>
            {index + 1} of {analysis.samples.length} · {sample.distanceKm.toFixed(1)} km
          </option>)}
        </select></label>
        <div role="status">
          <strong>{selected.etaDisplay}</strong><p>{selected.pointTimeZone} · {selected.weather.condition}</p>
          <p>Visibility {selected.weather.visibilityKm === null ? "unavailable" : `${selected.weather.visibilityKm.toFixed(1)} km`} ·
            {" "}Snowfall {selected.weather.snowfallCm === null ? "unavailable" : `${selected.weather.snowfallCm} cm`} ·
            {" "}Wind gust {selected.weather.windGustKph === null ? "unavailable" : `${selected.weather.windGustKph} kph`}</p>
          <p>{incompleteIds.has(selected.id) ? "Incomplete forecast" : `${selected.label} modeled hazard · ${selected.score}/100`}</p>
        </div>
      </div>}
      {incompleteIds.size > 0 && <p className="px-4 py-2 text-sm text-slate-300">Gray markers or dashed sections indicate incomplete weather data.</p>}
    </div>
  );
}
