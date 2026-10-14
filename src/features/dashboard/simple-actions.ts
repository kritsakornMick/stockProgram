"use server";

import { loadSimpleDashboard } from "@/features/dashboard/simple-queries";
import type { SimpleDashboardData } from "@/features/dashboard/simple-types";
import { authorizeAction } from "@/lib/auth";
import { actionError, type ActionResult } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

// The fetcher of the live simple dashboard: staff only, the caller's own client.
export async function loadSimpleDashboardAction(): Promise<
  ActionResult<SimpleDashboardData>
> {
  const auth = await authorizeAction(["admin", "staff"]);
  if (!auth.ok) return { ok: false, error: auth.error };
  const data = await loadSimpleDashboard(await createClient());
  if (!data) {
    logger.error(
      "dashboard.simple_failed",
      new Error("a dashboard query failed"),
    );
    return { ok: false, error: actionError("UNKNOWN") };
  }
  return { ok: true, data };
}
