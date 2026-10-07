"use server";

import { z } from "zod";

import { loadNotifications } from "@/features/notifications/queries";
import type { NotificationsData } from "@/features/notifications/types";
import { authorizeAction } from "@/lib/auth";
import { actionError, toActionError, type ActionResult } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";

// Staff and customer users only (a user without a role gets FORBIDDEN).
const ROLES = ["admin", "staff", "customer"] as const;

export async function loadNotificationsAction(): Promise<
  ActionResult<NotificationsData>
> {
  const auth = await authorizeAction(ROLES);
  if (!auth.ok) return { ok: false, error: auth.error };
  const supabase = await createClient();
  const data = await loadNotifications(supabase);
  if (!data) return { ok: false, error: actionError("UNKNOWN") };
  return { ok: true, data };
}

const markSchema = z.object({
  // Null marks everything the caller can see.
  ids: z.array(z.uuid()).max(100).nullable(),
});

export async function markNotificationsReadAction(
  input: unknown,
): Promise<ActionResult<NotificationsData>> {
  const auth = await authorizeAction(ROLES);
  if (!auth.ok) return { ok: false, error: auth.error };
  const parsed = markSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: actionError("VALIDATION_FAILED") };
  }

  const supabase = await createClient();
  // security invoker + row-level security: only the caller's own marks, only visible notifications.
  const { error } = await supabase.rpc("mark_notifications_read", {
    p_ids: parsed.data.ids ?? undefined,
  });
  if (error) return { ok: false, error: toActionError(error) };

  const data = await loadNotifications(supabase);
  if (!data) return { ok: false, error: actionError("UNKNOWN") };
  return { ok: true, data };
}
