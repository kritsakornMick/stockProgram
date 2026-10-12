import { NextResponse, type NextRequest } from "next/server";

import {
  LIMITED_HTML,
  UNAVAILABLE_HTML,
  checkTrackingGate,
} from "@/features/tracking/gate";
import { updateSession } from "@/lib/supabase/proxy";

// Headers of every public tracking response: not indexed, no referrer, never cached.
const TRACKING_HEADERS = {
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
} as const;

function withTrackingHeaders(response: NextResponse): NextResponse {
  for (const [name, value] of Object.entries(TRACKING_HEADERS)) {
    response.headers.set(name, value);
  }
  return response;
}

// A visit to /track/<code>. Not /track (the form) and not /track/go (the form's redirect).
function isTrackingLookup(request: NextRequest): boolean {
  const { pathname } = request.nextUrl;
  return (
    request.method === "GET" &&
    pathname.startsWith("/track/") &&
    pathname !== "/track/go" &&
    pathname.length > "/track/".length
  );
}

async function trackingLookupProxy(
  request: NextRequest,
): Promise<NextResponse> {
  const gate = await checkTrackingGate((name) => request.headers.get(name));
  if (gate !== "allowed") {
    return new NextResponse(
      gate === "limited" ? LIMITED_HTML : UNAVAILABLE_HTML,
      {
        status: gate === "limited" ? 429 : 503,
        headers: {
          ...TRACKING_HEADERS,
          "Content-Type": "text/html; charset=utf-8",
          "Retry-After": "60",
        },
      },
    );
  }
  return withTrackingHeaders(NextResponse.next());
}

export async function proxy(request: NextRequest) {
  // The public tracking pages have no session: they get the rate limit and their own headers
  // instead of the sign-in refresh.
  if (isTrackingLookup(request)) return trackingLookupProxy(request);
  const { pathname } = request.nextUrl;
  if (pathname === "/track" || pathname === "/track/go") {
    return withTrackingHeaders(NextResponse.next());
  }
  return updateSession(request);
}

export const config = {
  matcher: [
    // Everything except Next.js internals and static files (images, fonts, icons, robots/sitemap).
    "/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|manifest.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff|woff2)$).*)",
  ],
};
