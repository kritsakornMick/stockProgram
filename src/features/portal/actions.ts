"use server";

import { loadPortalData } from "@/features/portal/queries";
import { portalParamsSchema, type PortalData } from "@/features/portal/types";
import { authorizeAction } from "@/lib/auth";
import { actionError, type ActionResult } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

// The fetcher of the live portal: customer users only, the caller's own client.
export async function loadPortalAction(
  input: unknown,
): Promise<ActionResult<PortalData>> {
  const auth = await authorizeAction(["customer"]);
  if (!auth.ok) return { ok: false, error: auth.error };
  const parsed = portalParamsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: actionError("VALIDATION_FAILED") };
  }
  const supabase = await createClient();
  const data = await loadPortalData(supabase, parsed.data);
  if (!data) {
    logger.error("portal.load_failed", new Error("a portal function failed"));
    return { ok: false, error: actionError("UNKNOWN") };
  }
  return { ok: true, data };
}
