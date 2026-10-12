import { NextResponse, type NextRequest } from "next/server";

// The tracking form's target: cleans what was typed (spaces and dashes removed, upper case) and
// sends the visitor to /track/<code>. Anything that is not a code goes to the same page and gets
// the same "not found" answer as an unknown code.
export function GET(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get("code") ?? "";
  const code = raw
    .replace(/[\s-]/g, "")
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "")
    .slice(0, 20);
  const target = new URL(`/track/${code || "-"}`, request.nextUrl.origin);
  const response = NextResponse.redirect(target, 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
