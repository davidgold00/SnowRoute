import "server-only";

import { z } from "zod";

import { decodePolyline } from "@/lib/polyline";
import type { Coordinate, LocationSuggestion } from "@/lib/types";

const HEIGIT_BASE_URL = "https://api.heigit.org";
const GEOCODE_TTL_MS = 1000 * 60 * 60 * 12;
const ROUTE_TTL_MS = 1000 * 60 * 10;
const MAX_CACHE_ENTRIES = 256;
const PROVIDER_TIMEOUT_MS = 8_000;
const MAX_STOPS = 50;

type CacheEntry<T> = {
  expiresAt: number;
  value: T;
};

const nonemptyText = z.string().trim().min(1);
const longitude = z.number().finite().min(-180).max(180);
const latitude = z.number().finite().min(-90).max(90);
const coordinateSchema = z.object({ lat: latitude, lon: longitude });
const geocodeEnvelope = z.object({ features: z.array(z.unknown()) });
const geocodeFeature = z.object({
  geometry: z.object({ coordinates: z.tuple([longitude, latitude]).rest(z.unknown()) }),
  properties: z.object({
    gid: nonemptyText.catch(""),
    label: nonemptyText.catch(""),
    country: nonemptyText.catch(""),
    region: nonemptyText.catch(""),
    county: nonemptyText.catch(""),
    locality: nonemptyText.catch(""),
    name: nonemptyText.catch(""),
  }),
});
const directionsEnvelope = z.object({
  routes: z.array(z.object({
    geometry: z.string().min(1).max(2_000_000),
    summary: z.object({
      distance: z.number().finite().positive(),
      duration: z.number().finite().positive(),
    }),
  })).min(1),
});
const providerError = z.object({ error: z.object({ code: z.number().int() }) });

const geocodeCache = new Map<string, CacheEntry<LocationSuggestion[]>>();
const routeCache = new Map<
  string,
  CacheEntry<{
    encodedPolyline: string;
    distanceKm: number;
    durationMinutes: number;
  }>
>();

function getCachedValue<T>(cache: Map<string, CacheEntry<T>>, key: string) {
  const cached = cache.get(key);

  if (!cached) {
    return null;
  }

  if (cached.expiresAt < Date.now()) {
    cache.delete(key);
    return null;
  }

  return cached.value;
}

function setCachedValue<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  ttlMs: number,
  value: T,
) {
  if (cache.size >= MAX_CACHE_ENTRIES && !cache.has(key)) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, {
    expiresAt: Date.now() + ttlMs,
    value,
  });
}

function getOrsApiKey() {
  const apiKey = process.env.ORS_API_KEY?.trim();

  if (!apiKey) {
    throw new Error("Missing ORS_API_KEY. Add it to your local environment.");
  }

  return apiKey;
}

async function requestProvider(url: string, init: RequestInit, service: "Geocoding" | "Routing") {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS), cache: "no-store" });
  } catch {
    // Fetch errors can include a request URL; never expose it or its query parameters.
    throw new Error(`${service} provider is unreachable or timed out. Try again shortly.`);
  }
  if (response.status === 429) {
    throw new Error(`${service} provider request limit reached. Try again shortly.`);
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error(`${service} provider denied access. Check the routing service configuration.`);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`${service} provider returned an unreadable response.`);
  }
  if (!response.ok) {
    const parsed = providerError.safeParse(payload);
    const code = parsed.success ? parsed.data.error.code : null;
    if (service === "Routing" && (code === 2009 || code === 2010)) {
      throw new Error("No drivable route was found. Check for disconnected roads or move the selected stops closer to mapped roads.");
    }
    if (service === "Routing" && code === 2004) {
      throw new Error("This route exceeds the routing provider's limits. Try breaking it into shorter legs.");
    }
    throw new Error(`${service} provider request failed (HTTP ${response.status}). Try again shortly.`);
  }
  return payload;
}

export async function geocodeLocation(query: string) {
  const normalizedQuery = query.trim().toLowerCase();

  if (normalizedQuery.length < 2) {
    return [];
  }

  const cached = getCachedValue(geocodeCache, normalizedQuery);

  if (cached) {
    return cached;
  }

  const params = new URLSearchParams({
    text: query.trim(),
    size: "5",
  });

  const result = geocodeEnvelope.safeParse(await requestProvider(
    `${HEIGIT_BASE_URL}/pelias/v1/search?${params}`,
    { headers: { Accept: "application/json", Authorization: getOrsApiKey() } },
    "Geocoding",
  ));
  if (!result.success) throw new Error("The geocoding provider returned an unexpected response.");

  const suggestions: LocationSuggestion[] = [];
  for (const rawFeature of result.data.features) {
    const parsed = geocodeFeature.safeParse(rawFeature);
    if (!parsed.success) continue;
    const { geometry, properties } = parsed.data;
    const { gid, country, region, county, locality, name } = properties;
    const label = properties.label || [...new Set([name, locality, region, country].filter(Boolean))].join(", ");
    if (!label) continue;
    const [lon, lat] = geometry.coordinates;
    suggestions.push({
      id: gid || `${label.toLowerCase().replace(/\s+/g, "-")}-${lat}-${lon}`,
      label,
      lat,
      lon,
      country: country || null,
      region: region || county || locality || null,
    });
  }
  if (result.data.features.length > 0 && suggestions.length === 0) {
    throw new Error("The geocoding provider returned invalid locations.");
  }

  setCachedValue(geocodeCache, normalizedQuery, GEOCODE_TTL_MS, suggestions);

  return suggestions;
}

export async function getRouteDirections(stops: Coordinate[]) {
  if (stops.length < 2) {
    throw new Error("A route needs at least an origin and a destination.");
  }

  if (stops.length > MAX_STOPS) {
    throw new Error("This route has more stops than the routing provider supports.");
  }
  if (!stops.every((stop) => coordinateSchema.safeParse(stop).success)) {
    throw new Error("Each route stop must have valid latitude and longitude.");
  }

  const cacheKey = JSON.stringify(stops);
  const cached = getCachedValue(routeCache, cacheKey);

  if (cached) {
    return cached;
  }

  const result = directionsEnvelope.safeParse(await requestProvider(
    `${HEIGIT_BASE_URL}/openrouteservice/v2/directions/driving-car/json`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: getOrsApiKey(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        coordinates: stops.map((stop) => [stop.lon, stop.lat]),
        instructions: false,
        geometry_simplify: false,
      }),
    },
    "Routing",
  ));
  if (!result.success) {
    throw new Error("The routing provider returned an unexpected response.");
  }

  const route = result.data.routes[0];
  const encodedPolyline = route.geometry;
  try {
    if (decodePolyline(encodedPolyline).length < 2) throw new Error();
  } catch {
    throw new Error("The routing provider did not return a valid drivable path.");
  }
  const distanceMeters = route.summary.distance;
  const durationSeconds = route.summary.duration;

  const normalizedRoute = {
    encodedPolyline,
    distanceKm: distanceMeters / 1000,
    durationMinutes: durationSeconds / 60,
  };

  setCachedValue(routeCache, cacheKey, ROUTE_TTL_MS, normalizedRoute);

  return normalizedRoute;
}
