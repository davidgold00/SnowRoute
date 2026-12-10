import { NextResponse } from "next/server";

import { analyzeRoute } from "@/lib/analysis";
import { analyzeRouteInputSchema } from "@/lib/types";

const MAX_FORECAST_LOOKAHEAD_DAYS = 15;

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: "Send a valid JSON route request." }, { status: 400 });
  }

  const payload = analyzeRouteInputSchema.safeParse(body);
  if (!payload.success) {
    return NextResponse.json({
      message: "Choose valid stops, a departure time and time zone, and a maximum wait of 0, 60 or 120 minutes.",
    }, { status: 400 });
  }

  const departureMs = Date.parse(payload.data.departureTimeUtc);
  const now = Date.now();
  const latestComparedDeparture = departureMs + payload.data.maxDelayMinutes * 60_000;
  if (!Number.isFinite(departureMs) || departureMs < now - 60 * 60_000) {
    return NextResponse.json({ message: "Choose a current or future departure time." }, { status: 400 });
  }
  if (latestComparedDeparture > now + MAX_FORECAST_LOOKAHEAD_DAYS * 86_400_000) {
    return NextResponse.json({
      message: "All departure options must be within 15 days. Pick an earlier departure or a shorter maximum wait.",
    }, { status: 400 });
  }

  try {
    return NextResponse.json(await analyzeRoute(payload.data));
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("Missing ORS_API_KEY")) {
      return NextResponse.json({ message: "Routing is not configured on this server." }, { status: 503 });
    }
    const ownProviderMessage = /^(The routing provider|No drivable route|Routing provider|This route exceeds|The route provider)/.test(message);
    return NextResponse.json({
      message: ownProviderMessage ? message : "Could not analyze that route. Check the stops and try again.",
    }, { status: 502 });
  }
}
