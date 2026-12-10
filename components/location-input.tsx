"use client";

import { useEffect, useId, useRef, useState } from "react";

import { useGeocodeSearch } from "@/hooks/use-geocode-search";
import { parseCoordinateStop } from "@/lib/location-coordinates";
import type { LocationSuggestion } from "@/lib/types";

type Props = {
  id: string;
  label: string;
  value: string;
  selectedLocation: LocationSuggestion | null;
  onValueChange: (value: string) => void;
  onSelect: (location: LocationSuggestion) => void;
  invalid: boolean;
  disabled: boolean;
};

export function LocationInput({ id, label, value, selectedLocation, onValueChange, onSelect, invalid, disabled }: Props) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const coordinates = parseCoordinateStop(value);
  const searching = open && !disabled && !selectedLocation && !coordinates && value.trim().length >= 2;
  const { suggestions, isLoading, error, retry } = useGeocodeSearch(value, searching);
  const expanded = searching && suggestions.length > 0;
  const activeId = expanded && suggestions[active] ? `${listId}-${active}` : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [activeId]);

  function choose(location: LocationSuggestion) {
    onSelect(location);
    setActive(-1);
    setOpen(false);
  }

  const resolved = selectedLocation ?? coordinates;
  const message = searching && isLoading ? "Searching places…"
    : searching && error ? "Place search is unavailable. Retry or enter coordinates."
    : searching && !expanded ? "No matches. Try a more specific place or enter coordinates."
    : invalid ? `Choose a location for ${label.toLowerCase()} or enter latitude, longitude.`
    : resolved ? `Coordinates · ${resolved.lat.toFixed(4)}, ${resolved.lon.toFixed(4)}` : "";

  return (
    <div className="trip-stop" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <label htmlFor={id}>{label}</label>
      <input ref={input} id={id} value={value} disabled={disabled} type="text" autoComplete="off"
        role="combobox" aria-autocomplete="list" aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined} aria-activedescendant={activeId}
        aria-describedby={`${id}-note`} aria-invalid={invalid || undefined}
        placeholder="City, address or coordinates"
        onFocus={() => { setOpen(true); setActive(-1); }}
        onChange={(event) => { onValueChange(event.target.value); setActive(-1); setOpen(true); }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape" && open) {
            event.preventDefault();
            setOpen(false);
            setActive(-1);
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            if (suggestions.length) setActive(event.key === "ArrowDown"
              ? Math.min(active + 1, suggestions.length - 1)
              : active < 0 ? suggestions.length - 1 : Math.max(active - 1, 0));
          } else if (event.key === "Enter" && searching) {
            event.preventDefault();
            if (activeId) choose(suggestions[active]);
          }
        }} />
      {expanded && <ul id={listId} role="listbox" aria-label={`${label} matches`} className="trip-matches">
        {suggestions.map((place, index) => <li role="option" id={`${listId}-${index}`} key={place.id}
          aria-selected={index === active} onMouseDown={(event) => event.preventDefault()}
          onClick={() => choose(place)}>
          <strong>{place.label}</strong>
          <small>{[place.region, place.country].filter(Boolean).join(" · ")}</small>
        </li>)}
      </ul>}
      <div id={`${id}-note`} role="status" className={invalid || error ? "field-note problem" : "field-note"}>
        {message}
        {searching && error && <button className="text-action" type="button" onClick={() => {
          input.current?.focus(); retry();
        }}>Retry search</button>}
        {expanded && <span className="sr-only">{suggestions.length} matches. Use arrow keys and Enter to choose.</span>}
      </div>
    </div>
  );
}
