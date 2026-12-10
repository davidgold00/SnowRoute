"""Run against a local production build with Python Playwright and Chromium installed.

python tests/trip_workflow.py http://127.0.0.1:3180
Use CHROMIUM_PATH to select a system Chromium instead of Playwright's installation.
Only the local app's geocoding and analysis requests are fulfilled by fixtures.
"""

import asyncio
import os
import sys
from datetime import datetime, timedelta

from playwright.async_api import async_playwright, expect


def forecast(departure):
    coordinates = [{"lat": 42.36, "lon": -71.059}, {"lat": 42.374, "lon": -71.11}]
    windows = []
    for offset in (0, 60, 120):
        time = datetime.fromisoformat(departure.replace("Z", "+00:00")) + timedelta(minutes=offset)
        missing = offset == 60
        samples = []
        for i, point in enumerate(coordinates):
            eta = time + timedelta(minutes=12 * i)
            samples.append({
                "id": f"point-{i}", "coordinate": point, "distanceKm": 5.4 * i,
                "etaUtc": eta.isoformat(), "etaDisplay": eta.strftime("%H:%M UTC"),
                "pointTimeZone": "UTC", "score": 5, "label": "Low", "factors": [],
                "explanationFactors": [], "weather": {
                    "condition": "Forecast unavailable" if missing else "Clear skies",
                    "summary": "Forecast unavailable" if missing else "Clear skies",
                    "source": "unavailable" if missing else "exact",
                    "visibilityKm": None if missing else 12, "windGustKph": None if missing else 7,
                    "snowfallCm": None if missing else 0,
                },
            })
        segment = {"id": "road", "coordinates": coordinates, "score": 5, "label": "Low",
                   "fromSampleId": samples[0]["id"], "toSampleId": samples[1]["id"]}
        count = len(samples) if missing else 0
        quality = {key: count for key in ("unmatchedSamples", "missingSnowfallSamples",
                                          "missingVisibilitySamples", "incompleteWeatherSamples")}
        quality["fallbackMatches"] = 0
        summary = {"overallScore": 5, "overallLabel": "Low", "recommendation": "Safe",
                   "dataQuality": quality, "averageScore": 5, "maxScore": 5, "worstSegmentId": "road"}
        windows.append({"offsetMinutes": offset, "departureTimeUtc": time.isoformat(),
                        "coveredCheckpoints": 2 - count, "totalCheckpoints": 2,
                        "lowVisibilityCheckpoints": 0, "samples": samples, "segments": [segment],
                        "summary": summary, "hazardWindows": []})
    return {**windows[0], "departureWindows": windows, "departureComparison": {"status": "incomplete"},
            "route": {"coordinates": coordinates, "durationMinutes": 12, "distanceKm": 5.4,
                      "segments": windows[0]["segments"]}}


async def run(browser, url, width, height):
    page = await browser.new_page(viewport={"width": width, "height": height}, timezone_id="America/New_York",
                                  has_touch=width < 600, reduced_motion="reduce")
    exceptions = []
    page.on("pageerror", lambda error: exceptions.append(str(error)))
    failed_search = True
    failed_route = False
    requests = []
    old_started = asyncio.Event()
    release_old = asyncio.Event()

    async def places(route):
        nonlocal failed_search
        key = route.request.post_data_json["query"]
        if key == "old":
            old_started.set()
            await release_old.wait()
        if key == "boston" and failed_search:
            failed_search = False
            return await route.fulfill(status=503, body="")
        await route.fulfill(json=[{"id": key, "label": key.title(), "region": "Massachusetts",
                                  "country": "USA", "lat": 42.36, "lon": -71.059}])

    async def analyze(route):
        requests.append(route.request.post_data_json)
        await asyncio.sleep(0.25)
        if failed_route:
            await route.fulfill(status=503, content_type="text/html", body="Unavailable")
        else:
            await route.fulfill(json=forecast(requests[-1]["departureTimeUtc"]))

    await page.route("**/api/geocode", places)
    await page.route("**/api/analyze", analyze)
    await page.route("**/*.tile.openstreetmap.org/**", lambda route: route.abort())
    await page.goto(url.rstrip("/") + "/analyze-trip")
    origin = page.get_by_role("combobox", name="Origin", exact=True)
    dest = page.get_by_role("combobox", name="Destination", exact=True)
    submit = page.get_by_role("button", name="Compare route weather")
    await expect(page.get_by_text("Time zone · America/New_York")).to_be_visible()
    print(f"{width}x{height}: initial headings={await page.locator('h1,h2').count()}, "
          f"submit top={round((await submit.bounding_box())['y'])}")
    async def check_width():
        assert await page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    await check_width()
    await submit.click()
    await expect(origin).to_be_focused()
    await expect(origin).to_have_attribute("aria-invalid", "true")
    await origin.fill("Old")
    await asyncio.wait_for(old_started.wait(), 5)
    await origin.fill("Boston")
    release_old.set()
    await expect(page.get_by_role("option", name="Old", exact=False)).to_have_count(0)
    await page.get_by_role("button", name="Retry search").click()
    await expect(page.get_by_role("option", name="Boston", exact=False)).to_be_visible()
    await origin.press("Escape")
    await expect(origin).to_have_attribute("aria-expanded", "false")
    await origin.press("ArrowDown")
    await expect(page.get_by_role("listbox")).to_be_visible()
    if not await origin.get_attribute("aria-activedescendant"):
        await origin.press("ArrowDown")
    await origin.press("Enter")
    await expect(origin).to_have_value("Boston")
    await origin.press("Tab")
    await expect(dest).to_be_focused()
    await dest.fill("42.3736,-71.1097")
    await page.get_by_role("button", name="Add waypoint").click()
    waypoint = page.get_by_role("combobox", name="Waypoint 1")
    await expect(waypoint).to_be_focused()
    await waypoint.fill("42.367,-71.077")
    await page.get_by_text("Departure options", exact=False).first.click()
    await expect(page.get_by_label("Maximum wait to compare")).to_have_value("120")
    await submit.click()
    await expect(page.get_by_role("button", name="Loading forecast…")).to_be_disabled()
    await expect(page.get_by_role("heading", level=1)).to_be_focused()
    assert requests[-1]["waypoints"][0]["lat"] == 42.367 and requests[-1]["destination"]["lon"] == -71.1097
    assert requests[-1]["clientTimeZone"] == "America/New_York"
    group = page.get_by_role("group", name="Inspect a departure window")
    windows = group.get_by_role("button")
    assert [x.splitlines()[0] for x in await windows.all_inner_texts()] == ["Planned departure", "+1h", "+2h"]
    await expect(windows.nth(0)).to_have_attribute("aria-pressed", "true")
    await windows.nth(1).press("Enter")
    await expect(page.get_by_text("Forecast inputs are incomplete", exact=False)).to_be_visible()
    await expect(page.get_by_text("Hazard windows unavailable.")).to_be_visible()
    await expect(page.get_by_text("Coverage differs or is incomplete.", exact=False)).to_be_visible()
    await expect(page.get_by_text("Gray markers or dashed", exact=False)).to_be_visible()
    await expect(page.get_by_text("Some map tiles are unavailable.", exact=False)).to_be_visible()
    await page.get_by_label("Inspect checkpoint").select_option(index=1)
    await expect(page.locator(".trip-checkpoint-list button").last).to_have_attribute("aria-pressed", "true")
    if width < 600:
        await windows.nth(2).tap()
    else:
        await windows.nth(2).click()
    await expect(page.locator(".map-inspector")).to_contain_text("Clear skies")
    await page.locator(".leaflet-interactive").last.click(force=True)
    await expect(page.locator(".leaflet-popup-content")).to_contain_text("Clear skies")
    await check_width()
    await page.get_by_role("button", name="Edit trip").first.press("Enter")
    await expect(origin).to_be_focused()
    await expect(waypoint).to_have_value("42.367,-71.077")
    await page.get_by_role("button", name="Remove waypoint 1").click()
    await expect(dest).to_be_focused()
    await dest.fill("42.38,-71.12")
    failed_route = True
    await submit.click()
    await expect(page.get_by_role("alert").filter(has_text="forecast service")).to_contain_text("ready to retry")
    await expect(dest).to_have_value("42.38,-71.12")
    await page.get_by_role("button", name="View previous forecast").click()
    await expect(page.get_by_role("heading", level=1)).to_contain_text("42.3736")
    await page.get_by_role("button", name="Edit trip").first.click()
    await expect(dest).to_have_value("42.38,-71.12")
    failed_route = False
    await submit.click()
    await expect(page.get_by_role("heading", level=1)).to_contain_text("42.38, -71.12")
    await check_width()
    assert not exceptions, exceptions
    await page.close()


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        for size in [(1363, 936), (390, 844), (320, 740)]:
            await run(browser, sys.argv[1], *size)
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
