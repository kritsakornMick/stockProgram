import "server-only";

import { query, type Tx } from "@/lib/db";

// The record of who changed products and users (stock itself has its own history). One Thai sentence.
export async function audit(
  userId: string,
  action: string,
  summary: string,
  run: Tx = query,
): Promise<void> {
  await run(
    "insert into audit_log (user_id, action, summary) values ($1, $2, $3)",
    [userId, action, summary.slice(0, 500)],
  );
}
