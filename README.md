# SnowRoute

SnowRoute is a winter trip-planning prototype. It compares hourly forecasts with estimated arrival times at points along a route so a traveler can see which stretches warrant a closer check.

**The score is a forecast-based heuristic, not a road-safety rating.** It has not been validated against pavement observations, closures, or crashes. A low score cannot rule out icy roads, missing forecasts, or changing conditions.

## Try the live planner

[Open SnowRoute](https://snow-route.vercel.app/analyze-trip). No local setup or API key is needed to try the hosted planner. Enter two places (or decimal coordinates), select a departure time, and choose **Compare route weather**. Open **Departure options** to include later windows. The results show weather along the route and how much forecast coverage each window has; SnowRoute does not pick a departure for you.

[Planner walkthrough and usability checks](docs/trip-planner-ux-audit.md)

## Compare departure windows

Choose a planned departure and a maximum wait of zero, one or two hours. SnowRoute holds the route and travel-time estimate fixed, retrieves one weather series per rounded location for the analysis, and compares the ETA at each checkpoint under every option. The live provider blends forecast runs; this is a shared snapshot per location, not a claim that the live app uses one identified model issuance worldwide.

The comparison counts checkpoints below **1 mile of visibility**. A forecast more than 30 minutes from an ETA does not count as covered for this comparison. SnowRoute displays options in chronological order and does not choose or rank a departure, even with complete coverage. If coverage is incomplete, it warns that the counts are not directly comparable. View any window on the map to inspect snowfall, wind and other weather hazards separately.

**Historical test: 10% fewer observed low-visibility checkpoints, below the 20% target.** The rule using archived NOAA HRRR forecasts produced 9 versus 10 leaving at the planned time across 18 complete decisions on four held-out storms (72 checkpoints per option). Fixed one- and two-hour waits produced 7 and 8, respectively. Ten of 28 decisions lacked complete evidence and the improvement came from one decision. This is a regional test of the rule, not validation of live Open-Meteo forecasts, universal coverage, or safer driving. [Methods, source timestamps and reproducible data](replay/README.md)

### Research extension: archived visibility calibration

A separate [NOAA HRRR validation study](https://github.com/davidgold00/SnowRoute/pull/2) compared model-based visibility calibration with the raw forecast alert at nine airports across three regions. On 780 matched 2025 forecast-observation pairs, at the same 13 alerts, the raw threshold missed 10 of the 15 observed low-visibility pairs and calibration missed 11. The +25% improvement target failed. Only 15 pairs were positive, so the evidence is sparse. The draft also reports a separate storm-enriched sensitivity: at 52 alerts per method, calibration missed 16 of 27 routine-observation positives versus 13 for the raw threshold. These are repeated forecast-observation pairs, not unique incidents. Retain the raw benchmark in this research replay. The live planner's default Open-Meteo forecasts are not pinned to HRRR; this does not validate their accuracy or road safety, and the live planner remains unchanged.

### Coverage and limits

**Offline checkpoint experiment, not in the live planner.** At the same 16-point budget, adaptive sampling missed 21 low-visibility forecast segments versus 29 for uniform sampling on complete cases. The experiment used a dense archived forecast transect, not observations on actual roads. One departure was incomplete and one storm accounted for most of the improvement, so the live sampler remains unchanged. [Draft replay and release criteria](https://github.com/davidgold00/SnowRoute/pull/1)

- Origin, destination and up to eight waypoints can use search results or decimal latitude/longitude. Routes require a connected path in the openrouteservice driving graph and must be within [the hosted limits](https://openrouteservice.org/restrictions/). There is no straight-line fallback when directions fail.
- Checkpoints sample the route; they do not cover every road segment. Arrival estimates assume constant progress by distance and do not capture traffic, waypoint dwell, closures or weather-related slowdowns.
- All departures must be within 15 days. The provider may not have visibility for every location or lead time; a trip near the end of the horizon can extend beyond it. Missing values are not evidence of favorable weather.
- Route and search inputs are sent to the routing provider. Rounded checkpoints are sent to the forecast provider. No credentials belong in the repository or browser.

## Stack

- Next.js App Router with TypeScript strict mode
- Tailwind CSS for layout and visual system
- Leaflet + OpenStreetMap tiles for the route map
- openrouteservice via HeiGIT for geocoding and directions
- Open-Meteo for hourly forecast data
- Recharts for the risk timeline
- Zod for request validation
- Vitest for unit coverage

## Run locally

Local development needs a server-side openrouteservice API key for the HeiGIT-hosted endpoints. Use Node.js 22.12 or newer. See the [reliability audit](docs/reliability-audit.md) for checks and limits.

1. Install dependencies:

```bash
npm ci
```

2. Create `.env.local` and add your OpenRouteService API key:

```bash
ORS_API_KEY=your_key_here
```

3. Start the app:

```bash
npm run dev
```

4. Open `http://localhost:3000`.

## Architecture

The app is organized by responsibility so the domain logic stays portable and testable:

- `app/`: Next.js routes, route handlers, layout, and the single-page dashboard shell
- `components/`: interactive UI sections including the form, map, summary panel, table, and chart
- `lib/`: routing, polyline decoding, sampling, weather normalization, risk scoring, and orchestration
- `hooks/`: debounced client search behavior for place suggestions
- `tests/`: focused unit coverage for route sampling and risk logic

### Core domain modules

- `lib/routing.ts`: OpenRouteService geocoding and directions wrappers with cache protection
- `lib/polyline.ts`: encoded polyline decoding
- `lib/sampling.ts`: route interpolation, cumulative distances, and ETA sampling
- `lib/weather.ts`: Open-Meteo normalization, timezone-aware matching, caching, and concurrency control
- `lib/risk.ts`: explainable weather-hazard scoring and legacy response labels
- `lib/analysis.ts`: orchestration layer that turns a route request into one normalized analysis payload

## API Choices

### openrouteservice via HeiGIT

The server calls the [HeiGIT API](https://api.heigit.org/) for openrouteservice directions and Pelias geocoding. The environment variable remains `ORS_API_KEY` for compatibility; keep the key on the server. The old `api.openrouteservice.org` host is deprecated. [Migration notice](https://ask.openrouteservice.org/t/deprecating-api-openrouteservice-org-in-favour-of-api-heigit-org/7912/).

The service provides:

- It offers real directions and geocoding with a single API key and low setup friction.
- Its directions response includes encoded geometry that is straightforward to decode and sample.

Browser clients never call ORS directly. The app proxies requests through Next.js route handlers so the key stays server-side and responses can be normalized.

### Open-Meteo

Open-Meteo is the primary weather source because it provides a useful hourly forecast surface without requiring another secret. SnowRoute requests hourly temperature, precipitation, snowfall, visibility, wind speed, gusts, weather codes, and day/night state.

## Risk Model

SnowRoute uses an additive 0-100 score with transparent factors:

- Snowfall or solid precipitation: up to 30 points
- Precipitation near freezing as an icing proxy: up to 20 points
- Subfreezing temperatures: up to 10 points
- Low visibility: up to 15 points
- Wind and gusts: up to 15 points
- Hazardous weather codes such as freezing precipitation, dense fog, heavy snow, and storms: up to 10 points
- Night driving: 5 points

Risk labels:

- `0-24`: Low
- `25-49`: Moderate
- `50-74`: High
- `75-100`: Severe

The trip view describes **lower, elevated, high, or severe modeled weather hazard**. When input weather is incomplete, the lowest tier is shown as **Incomplete forecast coverage** instead. These are descriptions of the model, not directions to drive, delay, or cancel. For compatibility, the JSON `summary.recommendation` field still contains the legacy strings `Safe`, `Use caution`, `Delay recommended`, or `Avoid travel`. These labels are heuristic codes, not validated safety or departure advice. The UI maps them to the forecast hazard descriptions above using [`lib/forecast-copy.ts`](lib/forecast-copy.ts) and flags incomplete coverage. Integrations should retain this distinction and display coverage, rather than presenting the legacy strings as recommendations. The response codes and scoring thresholds are unchanged.

## Time-Aware Weather Matching

This is the product's core differentiator:

1. The route geometry is decoded and sampled evenly across the drive.
2. ETA is estimated for each sample by distance ratio across the total route duration.
3. Sample ETA is stored in UTC.
4. Open-Meteo forecasts are fetched for rounded route checkpoints with UTC epoch timestamps and local time-zone metadata.
5. UTC matching distinguishes repeated local times during daylight-saving transitions.
6. Broader hazard detail retains the nearest hourly forecast within two hours; only matches within 30 minutes qualify for the departure comparison.

If snowfall or visibility are missing, the app continues and surfaces data-quality notes instead of failing the whole analysis.

## Testing

Run the application tests and independent historical replay with:

```bash
npm test
npm run lint
npm run build
python3 replay/run.py
python3 -m unittest discover -s replay -v
```

Covered areas:

- cumulative distance and interpolation behavior
- sample count clamping and ETA progression
- duplicate coordinate handling
- risk labels and score thresholds
- icing, wind, visibility, night-driving, and severe weather boosts
- hazard window grouping and legacy response labels

## Future Improvements

- validate on more corridors and independent storms before using this rule to suggest a delay
- use per-leg durations and optional dwell times for more realistic arrival estimates
- persist recent analyses for trip planning workflows
- add radar overlays and road-condition feeds where available
- introduce saved thresholds or driver profiles for commercial fleets
- batch weather requests further for extremely long routes and premium quotas
