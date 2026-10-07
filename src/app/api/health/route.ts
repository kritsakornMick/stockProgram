import { NextResponse } from "next/server";

import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

// Proves the app can reach the database. Returns no data besides ok.
export async function GET() {
  const supabase = await createClient();
  const { error } = await supabase.rpc("app_health");
  if (error) {
    logger.error("health.app_health_failed", error);
    return NextResponse.json({ ok: false }, { status: 503 });
  }
  return NextResponse.json({ ok: true });
}
