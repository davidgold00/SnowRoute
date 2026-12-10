"use client";

import { useState, type FormEvent } from "react";
import { LocationInput } from "@/components/location-input";
import { parseCoordinateStop } from "@/lib/location-coordinates";
import type { DelayMinutes, LocationSuggestion } from "@/lib/types";

export type EditableStop = { id: string; query: string; selected: LocationSuggestion | null };

export function resolveStop(stop: EditableStop) {
  return stop.selected ?? parseCoordinateStop(stop.query);
}

type Props = {
  stops: EditableStop[];
  onChange: (id: string, query: string, selected?: LocationSuggestion) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
  departure: string;
  setDeparture: (time: string) => void;
  zone: string;
  delay: DelayMinutes;
  setDelay: (minutes: DelayMinutes) => void;
  busy: boolean;
  error: string | null;
  onSubmit: () => void;
};

export function RouteForm({ stops, onChange, onAdd, onRemove, departure, setDeparture, zone, delay, setDelay, busy, error, onSubmit }: Props) {
  const [attempted, setAttempted] = useState(false);
  const [date = "", time = ""] = departure.split("T");
  const invalidStop = (stop: EditableStop) =>
    !resolveStop(stop) && (stop.id === "origin" || stop.id === "destination" || Boolean(stop.query.trim()));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttempted(true);
    const invalid = stops.find(invalidStop);
    if (invalid) {
      document.getElementById(invalid.id)?.focus();
      return;
    }
    onSubmit();
  }

  return (
    <form onSubmit={submit} className="trip-form" aria-label="Trip details">
      <div className="trip-stops">
        {stops.map((stop, index) => {
          const waypoint = index > 0 && index < stops.length - 1;
          const label = waypoint ? `Waypoint ${index}` : index === 0 ? "Origin" : "Destination";
          return <div key={stop.id} className="stop-row">
            <LocationInput id={stop.id} label={label} value={stop.query} selectedLocation={stop.selected}
              onValueChange={(value) => onChange(stop.id, value)}
              onSelect={(place) => onChange(stop.id, place.label, place)}
              invalid={attempted && invalidStop(stop)} disabled={busy} />
            {waypoint && <button type="button" className="text-action" disabled={busy}
              aria-label={`Remove ${label.toLowerCase()}`} onClick={() => {
                onRemove(stop.id);
                document.getElementById(stops[index + 1].id)?.focus();
              }}>Remove</button>}
          </div>;
        })}
      </div>
      <button type="button" className="text-action" disabled={busy || stops.length >= 10}
        onClick={onAdd}>+ Add waypoint</button>
      <fieldset className="departure-fields" disabled={busy}>
        <legend>Departure</legend>
        <div className="trip-date-pair">
          <label>Date<input type="date" required value={date}
            onChange={(event) => setDeparture(`${event.target.value}T${time}`)} /></label>
          <label>Time<input type="time" required value={time}
            onChange={(event) => setDeparture(`${date}T${event.target.value}`)} /></label>
        </div>
        <p className="field-note">Time zone · {zone}</p>
      </fieldset>
      <details className="trip-options">
        <summary>Departure options <span>{delay === 0 ? "Planned time only" : `Up to ${delay / 60}h later`}</span></summary>
        <label>Maximum wait to compare
          <select value={delay} disabled={busy} onChange={(event) => setDelay(Number(event.target.value) as DelayMinutes)}>
            <option value={0}>Planned time only</option>
            <option value={60}>Up to 1 hour later</option>
            <option value={120}>Up to 2 hours later</option>
          </select>
        </label>
      </details>
      {error && <p role="alert" className="trip-alert">{error}</p>}
      <button className="trip-submit" disabled={busy} type="submit">
        {busy ? "Loading forecast…" : error ? "Retry trip forecast" : "Compare route weather"}
      </button>
      <p role="status" className="field-note">{busy ? "Finding the driving route and matching forecasts to checkpoint arrival times…" : ""}</p>
    </form>
  );
}
