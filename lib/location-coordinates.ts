import type { LocationSuggestion } from "@/lib/types";

export function parseCoordinateStop(value: string): LocationSuggestion | null {
  const parts = value.match(/^\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*,\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*$/);
  if (!parts) return null;
  const lat = Number(parts[1]);
  const lon = Number(parts[2]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { id: `coordinates:${lat},${lon}`, label: `${lat}, ${lon}`, lat, lon, region: null, country: null };
}
