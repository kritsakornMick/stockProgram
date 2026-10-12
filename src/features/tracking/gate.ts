import { createClient } from "@supabase/supabase-js";

import { callerHash, clientAddress } from "@/features/tracking/caller";

// The rate limit in front of /track/<code> (10 per minute and 100 per day per visitor, 2000 per
// minute for everybody: public.track_gate). It runs in the proxy so that a refused visit gets a
// real HTTP 429. It reads its settings straight from the environment because the proxy runs
// before the app's validated env modules; a missing setting refuses the visit (fail closed).
//
// This is one of the few places that uses the secret-key client: the gate counts visitors who are
// not signed in, so no user session exists to count them with.

export type GateResult = "allowed" | "limited" | "unavailable";

export async function checkTrackingGate(
  get: (name: string) => string | null,
): Promise<GateResult> {
  const secret = process.env.TRACKING_IP_HMAC_SECRET;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!secret || !url || !key) return "unavailable";

  const hash = callerHash(clientAddress(get), secret);
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.rpc("track_gate", { p_ip_hash: hash });
  if (error) return "unavailable";
  return data === true ? "allowed" : "limited";
}

// This page is served by the proxy, outside the app's CSS, so it carries its own copy of the Pinnacle
// tokens it uses (docs/DESIGN.md v2.1). tests/unit/contrast.test.ts checks that the copy still
// equals globals.css.
export const LIMITED_HTML = `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>ค้นหาบ่อยเกินไป · Pinnacle Express</title>
<style>
:root{--card:#ffffff;--foreground:#1a1a1a;--border:#dadedf;--primary:#0e7c7b;--warning-soft:#fff8cc;--warning-soft-foreground:#5e4500}
body{margin:0;font-family:"IBM Plex Sans Thai",system-ui,sans-serif;background:var(--card);color:var(--foreground);line-height:1.6}
header{background:var(--card);border-top:4px solid var(--primary);border-bottom:1px solid var(--border);padding:14px 16px;font-weight:600}
main{max-width:32rem;margin:0 auto;padding:32px 16px}
p{font-size:18px}
.note{border:2px solid var(--warning-soft-foreground);border-radius:12px;padding:16px;background:var(--warning-soft);color:var(--warning-soft-foreground);font-weight:600}
</style>
</head>
<body>
<header>จัดส่งโดย Pinnacle Express</header>
<main>
<p class="note" data-testid="rate-limited">ค้นหาบ่อยเกินไป กรุณารอสักครู่</p>
<p>ลองใหม่อีกครั้งในอีก 1 นาที</p>
</main>
</body>
</html>`;

export const UNAVAILABLE_HTML = LIMITED_HTML.replace(
  "ค้นหาบ่อยเกินไป กรุณารอสักครู่",
  "ระบบติดตามพัสดุไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่ภายหลัง",
)
  .replace(
    "ค้นหาบ่อยเกินไป · Pinnacle Express",
    "ติดตามพัสดุ · Pinnacle Express",
  )
  .replace(' data-testid="rate-limited"', ' data-testid="track-unavailable"')
  .replace("ลองใหม่อีกครั้งในอีก 1 นาที", "");
