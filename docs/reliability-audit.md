# SnowRoute reliability audit

## What changed

| Case | Fix or behavior | Verification |
| --- | --- | --- |
| Two ETAs for the same location in one hour | Reuse the downloaded series, then match each ETA independently. | 18:05 and 18:55 resolve to separate forecast hours in either processing order with one fetch. |
| Long lead time and daylight-saving changes | Request enough days to cover the latest planned checkpoint, subject to the provider limit. Keep UTC epoch timestamps distinct from local display. | Future departures and repeated local hours tested. |
| Missing, malformed or slow upstream data | Bound provider requests and caches, validate responses, and preserve other checkpoints if a forecast request fails. Missing forecasts are not displayed as low hazard or used to rank departures. | Provider-shaped fixtures for timeouts, rate limiting, partial outage, malformed payloads and bad geometry. |
| Unmatched places or disconnected roads | Allow explicit decimal coordinates, require a real routable path, and return useful errors without exposing credentials or upstream error text. | Public-coordinate fixture, request validation, and geocoder/router failure tests. |
| Short routes and routes near the date line | Keep full checkpoint distance precision through segment construction and wrap longitude on the short path. | Interpolation and path tests. |
| Mixed departure inputs or stale labels | Keep the compared geometry fixed, validate every departure against the horizon, and keep the route name from the actual analyzed request. | Endpoint tests plus desktop/mobile UI workflow. |
| Overconfident departure guidance | Compare a strict one-mile threshold and require all windows to have visibility data within 30 minutes at every checkpoint. Do not treat the weather comparison as driving advice. | Unit tests for boundary, tie and abstention; independent held-out archive replay. |

## Where the audit stops

- The rough arrival model still assumes constant speed by distance through the trip. It does not estimate stop duration, current traffic or delays from weather.
- The comparison does not establish live Open-Meteo forecast accuracy, local road visibility away from stations, pavement, closures or crash risk. The [replay](../replay/README.md) uses archived HRRR forecasts and recorded NOAA visibility, and missed the success target.
- The live Open-Meteo forecast response was checked for an Ann Arbor location. Routing/geocoding were tested with provider-shaped responses, not a live authenticated OpenRouteService call. A route still depends on provider graph coverage, distance and service limits.
- For public hosting, set deployment-specific rate limits or authenticated access as appropriate to protect provider quotas. Tests of request and cache limits do not establish high-volume capacity.
