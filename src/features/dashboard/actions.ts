"use server";

import { z } from "zod";

import { loadDashboardData } from "@/features/dashboard/queries";
import type { DashboardData } from "@/features/dashboard/types";
import { authorizeAction } from "@/lib/auth";
import { actionError, type ActionResult } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

const inputSchema = z.object({ warehouseId: z.uuid().nullable() });

// The fetcher of the live dashboard: staff only, the caller's own client.
export async function loadDashboardAction(
  input: unknown,
): Promise<ActionResult<DashboardData>> {
  const auth = await authorizeAction(["admin", "staff"]);
  if (!auth.ok) return { ok: false, error: auth.error };
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: actionError("VALIDATION_FAILED") };
  }

  const supabase = await createClient();
  const data = await loadDashboardData(supabase, parsed.data.warehouseId);
  if (!data) {
    logger.error(
      "dashboard.load_failed",
      new Error("a dashboard function failed"),
    );
    return { ok: false, error: actionError("UNKNOWN") };
  }
  return { ok: true, data };
}
