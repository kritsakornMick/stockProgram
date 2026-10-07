import "server-only";

import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/types/database";

// Writes "this admin did this to this record" to audit_log. User management runs through the
// secret-key client, where the row trigger cannot see who is acting, so each successful action
// calls this through the user-scoped client (docs/phase-1-review.md MAJOR-1). The database only
// accepts it from an admin with an MFA-verified session and refuses any detail key that
// contains "password". The change itself already happened, so a failure here is logged loudly
// but does not turn the admin's success into an error.
export async function logAdminAction(
  action: string,
  targetTable: string,
  targetId: string,
  detail?: Record<string, Json>,
): Promise<boolean> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("log_admin_action", {
    p_action: action,
    p_target_table: targetTable,
    p_target_id: targetId,
    p_detail: detail,
  });
  if (error) {
    logger.error("users.admin_audit_failed", error);
    return false;
  }
  return true;
}
