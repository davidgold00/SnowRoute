"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { DepartureComparison, departureLabel } from "@/components/departure-comparison";
import { RouteForm, resolveStop, type EditableStop } from "@/components/route-form";
import { SegmentTable } from "@/components/segment-table";
import { SummaryPanel } from "@/components/summary-panel";
import type { DelayMinutes, LocationSuggestion, RouteAnalysisResponse } from "@/lib/types";

const RouteMap = dynamic(() => import("@/components/route-map"), {
  ssr: false, loading: () => <p role="status">Loading route map…</p>,
});
const RiskTimeline = dynamic(() => import("@/components/risk-timeline").then((module) => module.RiskTimeline), { ssr: false });
const subscribe = () => () => {};

function localTime(date: Date) {
  const part = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}T${part(date.getHours())}:${part(date.getMinutes())}`;
}

function emptyStop(id: string): EditableStop {
  return { id, query: "", selected: null };
}

export function AnalyzeTripShell() {
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const [stops, setStops] = useState(() => [emptyStop("origin"), emptyStop("destination")]);
  const [departure, setDeparture] = useState(() => {
    const date = new Date();
    date.setMinutes(date.getMinutes() < 30 ? 30 : 60, 0, 0);
    return localTime(date);
  });
  const zone = hydrated ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" : "";
  const [delay, setDelay] = useState<DelayMinutes>(120);
  const [result, setResult] = useState<{ analysis: RouteAnalysisResponse; title: string; zone: string; via: string[] } | null>(null);
  const [offset, setOffset] = useState<DelayMinutes>(0);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [editing, setEditing] = useState(true);
  const [showTimeline, setShowTimeline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const nextWaypoint = useRef(0);
  const newStop = useRef<string | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (result) {
      const target = editing ? document.getElementById("origin") : heading.current;
      target?.focus();
      target?.scrollIntoView({ block: "center", behavior: "instant" });
    }
  }, [editing, result]);
  useEffect(() => {
    if (newStop.current) {
      document.getElementById(newStop.current)?.focus();
      newStop.current = null;
    }
  }, [stops]);

  function update(id: string, query: string, selected?: LocationSuggestion) {
    setStops((current) => current.map((s) => s.id === id ? { id, query, selected: selected ?? null } : s));
    setError(null);
  }

  async function analyze() {
    if (request.current) return;
    const locations = stops.map(resolveStop);
    const origin = locations[0];
    const destination = locations.at(-1);
    if (!origin || !destination) return;
    const date = new Date(departure);
    if (localTime(date) !== departure) {
      setError("Choose a valid departure date and time in your time zone.");
      return;
    }

    const waypoints = locations.slice(1, -1).filter((location) => location !== null);
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(null);
    const timer = window.setTimeout(() => controller.abort("timeout"), 90000);
    try {
      const response = await fetch("/api/analyze", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ origin, destination, waypoints,
          departureTimeUtc: date.toISOString(), clientTimeZone: zone, maxDelayMinutes: delay }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setError(body?.message || "The forecast service is unavailable. Your trip is ready to retry.");
        return;
      }
      const analysis: RouteAnalysisResponse = await response.json();
      if (controller.signal.aborted) return;
      setResult({ analysis, title: `${origin.label} to ${destination.label}`, zone, via: waypoints.map((stop) => stop.label) });
      setOffset(0);
      setActiveId(analysis.samples[0]?.id ?? null);
      setEditing(false);
    } catch {
      if (!controller.signal.aborted || controller.signal.reason === "timeout")
        setError("The forecast request could not finish. Check your connection and retry with these stops.");
    } finally {
      window.clearTimeout(timer);
      request.current = null;
      if (!controller.signal.aborted || controller.signal.reason === "timeout") setBusy(false);
    }
  }

  const windowResult = result?.analysis.departureWindows.find((item) => item.offsetMinutes === offset);
  const analysis = result && windowResult ? {
    ...result.analysis, ...windowResult, route: { ...result.analysis.route, segments: windowResult.segments },
  } : null;

  return <main className={`trip-planner ${editing ? "trip-entry" : "trip-results"}`}>
    <h1 tabIndex={-1} ref={heading}>{editing ? "Plan your trip" : result?.title}</h1>
    {editing ? <>
      <p className="trip-intro">Compare visibility and winter weather along your drive.</p>
      <RouteForm stops={stops} onChange={update}
        onAdd={() => {
          const id = `waypoint-${++nextWaypoint.current}`;
          newStop.current = id;
          setStops((list) => [...list.slice(0, -1), emptyStop(id), list[list.length - 1]]);
        }}
        onRemove={(id) => setStops((list) => list.filter((stop) => stop.id !== id))}
        departure={hydrated ? departure : ""} zone={zone} delay={delay}
        setDeparture={(value) => { setDeparture(value); setError(null); }}
        setDelay={(value) => { setDelay(value); setError(null); }}
        busy={busy} error={error} onSubmit={analyze} />
      {result && <button className="text-action" disabled={busy}
        onClick={() => { setError(null); setEditing(false); }}>View previous forecast</button>}
    </> : result && analysis && <>
      <div className="trip-result-bar"><p>{analysis.route.distanceKm.toFixed(1)} km · {analysis.route.durationMinutes} min drive</p>
        <button className="trip-secondary" onClick={() => setEditing(true)}>Edit trip</button></div>
      {result.via.length > 0 && <p className="trip-waypoints field-note">Via {result.via.join(" · ")}</p>}
      <DepartureComparison analysis={result.analysis} selected={offset} timeZone={result.zone}
        onSelect={(value) => {
          setOffset(value);
          const next = result.analysis.departureWindows.find((item) => item.offsetMinutes === value);
          const index = analysis.samples.findIndex((sample) => sample.id === activeId);
          setActiveId(next?.samples[Math.max(0, index)]?.id ?? null);
        }} />
      <div className="trip-weather-grid">
        <section className="trip-map-panel">
          <h2>Route forecast</h2><p className="field-note">{departureLabel(offset)} · Checkpoints in driving order</p>
          <RouteMap analysis={analysis} activeSampleId={activeId} onSelectSample={setActiveId} />
        </section>
        <SummaryPanel analysis={analysis} />
      </div>
      <SegmentTable samples={analysis.samples} activeSampleId={activeId} onSelectSample={setActiveId} />
      <details className="trip-chart" open={showTimeline} onToggle={(event) => setShowTimeline(event.currentTarget.open)}>
        <summary>Weather hazard timeline</summary>
        {showTimeline && <RiskTimeline samples={analysis.samples} activeSampleId={activeId} />}
      </details>
      <button className="trip-secondary" onClick={() => setEditing(true)}>Edit trip</button>
    </>}
  </main>;
}
