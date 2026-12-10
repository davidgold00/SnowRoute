import { formatInTimeZone } from "date-fns-tz";

import { checkDepartureCoverage, DEPARTURE_OFFSETS, summarizeVisibility } from "@/lib/departures";
import { decodePolyline } from "@/lib/polyline";
import { buildHazardWindows, buildTripSummary, scoreRouteSampleRisk } from "@/lib/risk";
import { getRouteDirections } from "@/lib/routing";
import { buildRiskSegments, sampleRoute } from "@/lib/sampling";
import type { AnalyzeRouteInput, DepartureWindow, RouteAnalysisResponse, RouteSample } from "@/lib/types";
import { resolveWeatherForSamples } from "@/lib/weather";

export async function analyzeRoute(input: AnalyzeRouteInput): Promise<RouteAnalysisResponse> {
  const orderedStops = [input.origin, ...input.waypoints, input.destination];
  const directions = await getRouteDirections(orderedStops);
  const routeCoordinates = decodePolyline(directions.encodedPolyline);

  if (routeCoordinates.length < 2 || routeCoordinates.some(({ lat, lon }) =>
    !Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180)) {
    throw new Error("The route provider did not return a drivable path.");
  }

  const baseDepartureMs = Date.parse(input.departureTimeUtc);
  const sampledPoints = sampleRoute({
    coordinates: routeCoordinates,
    departureTimeUtc: input.departureTimeUtc,
    durationMinutes: directions.durationMinutes,
  });
  const offsets = DEPARTURE_OFFSETS.filter((offset) => offset <= input.maxDelayMinutes);
  const pointsByDeparture = offsets.map((offset) => sampledPoints.map((sample) => ({
    ...sample,
    etaUtc: new Date(Date.parse(sample.etaUtc) + offset * 60_000).toISOString(),
  })));

  // Fetch one forecast series per location for all windows, not a new forecast per departure.
  const weatherMatches = await resolveWeatherForSamples(pointsByDeparture.flat());
  const departureWindows: DepartureWindow[] = offsets.map((offsetMinutes, windowIndex) => {
    const samples: RouteSample[] = pointsByDeparture[windowIndex].map((sample, index) => {
      const { weather, pointTimeZone } = weatherMatches[windowIndex * sampledPoints.length + index];
      const risk = scoreRouteSampleRisk({ etaUtc: sample.etaUtc, pointTimeZone, weather });

      return {
        id: `sample-${index + 1}`,
        coordinate: sample.coordinate,
        distanceKm: sample.distanceKm,
        etaUtc: sample.etaUtc,
        etaDisplay: formatInTimeZone(sample.etaUtc, input.clientTimeZone, "MMM d, HH:mm zzz"),
        pointTimeZone,
        weather,
        score: risk.score,
        label: risk.label,
        explanationFactors: risk.explanationFactors,
        factors: risk.factors,
      };
    });

    const segments = buildRiskSegments(routeCoordinates, samples);
    const hazardWindows = buildHazardWindows(samples, input.clientTimeZone);
    return {
      offsetMinutes,
      departureTimeUtc: new Date(baseDepartureMs + offsetMinutes * 60_000).toISOString(),
      ...summarizeVisibility(samples.map((sample) => sample.weather)),
      samples,
      hazardWindows,
      summary: buildTripSummary(samples, hazardWindows, segments),
      segments,
    };
  });
  const [baseline] = departureWindows;
  return {
    route: {
      coordinates: routeCoordinates,
      distanceKm: Number(directions.distanceKm.toFixed(1)),
      durationMinutes: Math.round(directions.durationMinutes),
      segments: baseline.segments,
    },
    samples: baseline.samples,
    hazardWindows: baseline.hazardWindows,
    summary: baseline.summary,
    departureWindows,
    departureComparison: checkDepartureCoverage(departureWindows),
  };
}
