import { createHmac } from "node:crypto";

// Who is asking, for the rate limit of the public tracking page. The address is never stored: it
// is turned into a keyed hash (HMAC-SHA256 with TRACKING_IP_HMAC_SECRET) and only the hash is sent
// to the database. This file has no "server-only" import because the proxy uses it too.

type HeaderGetter = (name: string) => string | null;

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const IPV6 = /^[0-9a-f:]+$/i;

function plausibleAddress(value: string): boolean {
  const text = value.trim();
  if (text.length === 0 || text.length > 45) return false;
  return IPV4.test(text) || (text.includes(":") && IPV6.test(text));
}

// The address of the visitor. Behind one trusted proxy (nginx, Caddy, a hosting platform) the
// proxy appends the real address to the END of X-Forwarded-For, so the last entry is the one that
// cannot be forged by the visitor; entries before it can be. X-Real-IP is used when there is no
// X-Forwarded-For. With neither header (for example `npm run dev` straight to the browser) every
// visitor shares the bucket "unknown", which is the safe direction: a stricter limit, never a
// bypass.
export function clientAddress(get: HeaderGetter): string {
  const forwarded = get("x-forwarded-for");
  if (forwarded) {
    const last = forwarded.split(",").at(-1)?.trim() ?? "";
    if (plausibleAddress(last)) return last.toLowerCase();
  }
  const real = get("x-real-ip");
  if (real && plausibleAddress(real)) return real.trim().toLowerCase();
  return "unknown";
}

// 64 hex characters: the value public.track_gate accepts.
export function callerHash(address: string, secret: string): string {
  return createHmac("sha256", secret).update(address).digest("hex");
}
