import "server-only";

import type { Coordinate, NormalizedWeatherSnapshot } from "@/lib/types";

const OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast";
const WEATHER_TTL_MS = 1000 * 60 * 15;
const DAY_MS = 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 5_000;
const BATCH_TIMEOUT_MS = 12_000;
const MAX_FORECAST_CACHE_ENTRIES = 384;
const MAX_MATCH_DISTANCE_MS = 1000 * 60 * 60 * 2;

type CacheEntry<T> = {
  expiresAt: number;
  value: T;
};

type ForecastRow = {
  timeUtc: string;
  temperatureC: number | null;
  precipitationMm: number | null;
  snowfallCm: number | null;
  visibilityKm: number | null;
  windSpeedKph: number | null;
  windGustKph: number | null;
  weatherCode: number | null;
  isDay: boolean | null;
};

type ForecastSeries = {
  timezone: string;
  rows: ForecastRow[];
};

type WeatherMatch = {
  pointTimeZone: string;
  weather: NormalizedWeatherSnapshot;
};

type WeatherSampleInput = {
  coordinate: Coordinate;
  etaUtc: string;
};

const forecastCache = new Map<string, CacheEntry<ForecastSeries>>();

const WEATHER_CODE_LABELS: Record<number, string> = {
  0: "Clear skies",
  1: "Mostly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Rime fog",
  51: "Light drizzle",
  53: "Steady drizzle",
  55: "Dense drizzle",
  56: "Freezing drizzle",
  57: "Heavy freezing drizzle",
  61: "Light rain",
  63: "Steady rain",
  65: "Heavy rain",
  66: "Freezing rain",
  67: "Heavy freezing rain",
  71: "Light snow",
  73: "Steady snow",
  75: "Heavy snow",
  77: "Snow grains",
  80: "Rain showers",
  81: "Heavy rain showers",
  82: "Violent rain showers",
  85: "Snow showers",
  86: "Heavy snow showers",
  95: "Thunderstorm",
  96: "Thunderstorm with hail",
  99: "Severe thunderstorm with hail",
};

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

function setCachedForecast(key: string, value: ForecastSeries) {
  if (forecastCache.size >= MAX_FORECAST_CACHE_ENTRIES) {
    const oldest = forecastCache.keys().next().value;
    if (oldest !== undefined) forecastCache.delete(oldest);
  }
  forecastCache.set(key, { expiresAt: Date.now() + WEATHER_TTL_MS, value });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function validTimeZone(value: unknown) {
  if (typeof value !== "string") return "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return value;
  } catch {
    return "UTC";
  }
}

function numberAt(values: unknown, index: number, length: number, nonnegative = false) {
  if (!Array.isArray(values) || values.length !== length) return null;
  const value: unknown = values[index];
  return typeof value === "number" && Number.isFinite(value) && (!nonnegative || value >= 0)
    ? value
    : null;
}

function parseForecastSeries(raw: unknown): ForecastSeries {
  const payload = asRecord(raw);
  const timezone = validTimeZone(payload.timezone);
  const hourly = asRecord(payload.hourly);
  const times = hourly.time;
  if (!Array.isArray(times)) return { timezone, rows: [] };

  const rows: ForecastRow[] = [];
  for (const [index, unixSeconds] of times.entries()) {
    if (
      typeof unixSeconds !== "number" ||
      !Number.isInteger(unixSeconds) ||
      Math.abs(unixSeconds) > 8.64e12
    ) continue;
    const readNumber = (key: string, nonnegative = true) =>
      numberAt(hourly[key], index, times.length, nonnegative);
    const visibility = readNumber("visibility");
    const weatherCode = readNumber("weather_code");
    const daylight = readNumber("is_day");

    rows.push({
      timeUtc: new Date(unixSeconds * 1000).toISOString(),
      temperatureC: readNumber("temperature_2m", false),
      precipitationMm: readNumber("precipitation"),
      snowfallCm: readNumber("snowfall"),
      visibilityKm: visibility === null ? null : visibility / 1000,
      windSpeedKph: readNumber("wind_speed_10m"),
      windGustKph: readNumber("wind_gusts_10m"),
      weatherCode:
        weatherCode !== null && Object.hasOwn(WEATHER_CODE_LABELS, weatherCode)
          ? weatherCode
          : null,
      isDay: daylight === 1 ? true : daylight === 0 ? false : null,
    });
  }
  rows.sort((a, b) => a.timeUtc.localeCompare(b.timeUtc));
  return { timezone, rows };
}

function getBucketKey(coordinate: Coordinate) {
  return `${coordinate.lat.toFixed(2)}:${coordinate.lon.toFixed(2)}`;
}

function buildWeatherSummary(snapshot: Omit<NormalizedWeatherSnapshot, "summary">) {
  const details = [snapshot.condition];

  if (typeof snapshot.temperatureC === "number") {
    details.push(`${snapshot.temperatureC.toFixed(0)}C`);
  }

  if (typeof snapshot.visibilityKm === "number") {
    details.push(`${snapshot.visibilityKm.toFixed(1)} km visibility`);
  }

  if (typeof snapshot.snowfallCm === "number" && snapshot.snowfallCm > 0.1) {
    details.push(`${snapshot.snowfallCm.toFixed(1)} cm snow`);
  } else if (
    typeof snapshot.precipitationMm === "number" &&
    snapshot.precipitationMm > 0.1
  ) {
    details.push(`${snapshot.precipitationMm.toFixed(1)} mm precipitation`);
  }

  return details.join(" • ");
}

function describeWeatherCode(code: number | null) {
  if (code === null) {
    return "Forecast unavailable";
  }

  return WEATHER_CODE_LABELS[code] ?? "Mixed winter conditions";
}

async function fetchForecastSeries(
  coordinate: Coordinate,
  forecastDays: number,
  deadline: AbortSignal,
): Promise<ForecastSeries> {
  const bucketKey = `${getBucketKey(coordinate)}:${forecastDays}`;
  const cached = getCachedValue(forecastCache, bucketKey);

  if (cached) {
    return cached;
  }

  deadline.throwIfAborted();
  const params = new URLSearchParams({
    latitude: coordinate.lat.toFixed(4),
    longitude: coordinate.lon.toFixed(4),
    timezone: "auto",
    timeformat: "unixtime",
    forecast_days: String(forecastDays),
    hourly: [
      "temperature_2m",
      "precipitation",
      "snowfall",
      "visibility",
      "wind_speed_10m",
      "wind_gusts_10m",
      "weather_code",
      "is_day",
    ].join(","),
  });

  const response = await fetch(`${OPEN_METEO_URL}?${params}`, {
    headers: {
      Accept: "application/json",
    },
    // Cache only parsed forecasts, not malformed or unsuccessful provider responses.
    signal: AbortSignal.any([deadline, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Weather request failed with status ${response.status}.`);
  }

  const series = parseForecastSeries(await response.json());
  if (series.rows.some(hasHazardData)) setCachedForecast(bucketKey, series);

  return series;
}

function createUnavailableSnapshot(pointTimeZone: string): WeatherMatch {
  const baseWeather = {
    temperatureC: null,
    precipitationMm: null,
    snowfallCm: null,
    visibilityKm: null,
    windSpeedKph: null,
    windGustKph: null,
    weatherCode: null,
    isDay: null,
    condition: "Forecast unavailable",
    matchedHourUtc: null,
    matchDistanceMinutes: null,
    source: "unavailable" as const,
  };

  return {
    pointTimeZone,
    weather: {
      ...baseWeather,
      summary: buildWeatherSummary(baseWeather),
    },
  };
}

function hasHazardData(row: ForecastRow) {
  return row.visibilityKm !== null ||
    row.snowfallCm !== null ||
    row.precipitationMm !== null ||
    row.windSpeedKph !== null ||
    row.windGustKph !== null ||
    row.weatherCode !== null;
}

function matchForecastToEta(series: ForecastSeries, etaUtc: string): WeatherMatch {
  const etaTime = new Date(etaUtc).getTime();
  let bestRow: ForecastRow | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const row of series.rows) {
    const distance = Math.abs(new Date(row.timeUtc).getTime() - etaTime);

    if (distance < bestDistance) {
      bestDistance = distance;
      bestRow = row;
    }
  }

  if (!bestRow || !hasHazardData(bestRow) || bestDistance > MAX_MATCH_DISTANCE_MS) {
    return createUnavailableSnapshot(series.timezone);
  }

  const source: "exact" | "nearest" =
    bestDistance <= 1000 * 60 * 30 ? "exact" : "nearest";
  const weatherWithoutSummary = {
    temperatureC: bestRow.temperatureC,
    precipitationMm: bestRow.precipitationMm,
    snowfallCm: bestRow.snowfallCm,
    visibilityKm: bestRow.visibilityKm,
    windSpeedKph: bestRow.windSpeedKph,
    windGustKph: bestRow.windGustKph,
    weatherCode: bestRow.weatherCode,
    isDay: bestRow.isDay,
    condition: describeWeatherCode(bestRow.weatherCode),
    matchedHourUtc: bestRow.timeUtc,
    matchDistanceMinutes: Math.round(bestDistance / (1000 * 60)),
    source,
  };

  return {
    pointTimeZone: series.timezone,
    weather: {
      ...weatherWithoutSummary,
      summary: buildWeatherSummary(weatherWithoutSummary),
    },
  };
}

async function runWithConcurrency<T, TResult>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<TResult>,
) {
  const results = new Array<TResult>(items.length);
  let cursor = 0;

  async function consumeQueue() {
    while (cursor < items.length) {
      const currentIndex = cursor;
      cursor += 1;
      results[currentIndex] = await worker(items[currentIndex]);
    }
  }

  const workers = Array.from(
    {
      length: Math.min(limit, items.length),
    },
    () => consumeQueue(),
  );

  await Promise.all(workers);

  return results;
}

export async function resolveWeatherForSamples(samples: WeatherSampleInput[]) {
  if (samples.length === 0) {
    return [];
  }

  const now = Date.now();
  const lastEta = samples.reduce((latest, { etaUtc }) => {
    const timestamp = Date.parse(etaUtc);
    return Number.isFinite(timestamp) ? Math.max(latest, timestamp) : latest;
  }, now);
  // One extra day for the provider's location-specific midnight and next-hour matching.
  const forecastDays = Math.min(16, Math.ceil((lastEta - now) / DAY_MS) + 2);

  const buckets = new Map<string, Coordinate>();

  for (const sample of samples) {
    const bucketCoordinate = {
      lat: Number(sample.coordinate.lat.toFixed(2)),
      lon: Number(sample.coordinate.lon.toFixed(2)),
    };

    buckets.set(getBucketKey(bucketCoordinate), bucketCoordinate);
  }

  const deadline = AbortSignal.timeout(BATCH_TIMEOUT_MS);
  const forecastEntries = Array.from(buckets.entries());
  const forecasts = await runWithConcurrency(forecastEntries, 6, async ([key, coordinate]) => {
    try {
      const forecast = await fetchForecastSeries(coordinate, forecastDays, deadline);
      return [key, forecast] as const;
    } catch {
      // The other locations still have usable coverage on a partial provider outage.
      return [key, null] as const;
    }
  });
  const forecastMap = new Map(forecasts);

  return samples.map((sample) => {
    const bucketCoordinate = {
      lat: Number(sample.coordinate.lat.toFixed(2)),
      lon: Number(sample.coordinate.lon.toFixed(2)),
    };
    const bucketKey = getBucketKey(bucketCoordinate);
    const forecast = forecastMap.get(bucketKey);
    return forecast
      ? matchForecastToEta(forecast, sample.etaUtc)
      : createUnavailableSnapshot("UTC");
  });
}
