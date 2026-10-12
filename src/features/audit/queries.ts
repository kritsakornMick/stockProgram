import "server-only";

import { isAuditAction } from "@/features/audit/labels";
import { createGuardedClient } from "@/lib/auth";
import { rpc } from "@/lib/db/rpc";
import { logger } from "@/lib/logger";
import type { Json } from "@/types/database";

// Read helpers of the audit viewer. The audit log can be read only by an admin whose session passed
// the second step (row-level security), and every page here is admin-only as well.

export const AUDIT_PAGE_SIZE = 50;

export type AuditFilter = {
  table: string;
  action: string;
  actorId: string;
  recordId: string;
  from: string;
  to: string;
  after: string;
};

export type AuditRow = {
  id: string;
  tableName: string;
  recordId: string;
  action: string;
  actorId: string | null;
  actorName: string | null;
  oldData: Json | null;
  newData: Json | null;
  createdAt: string;
};

export type AuditPage = {
  rows: AuditRow[];
  nextCursor: string | null;
  failed: boolean;
};

export type AuditOptions = {
  tables: string[];
  actors: { id: string; name: string }[];
};

export async function loadAuditOptions(): Promise<AuditOptions> {
  const supabase = await createGuardedClient(["admin"], { mfa: true });
  const [tables, actors] = await Promise.all([
    rpc(supabase, "audit_log_tables", {}),
    supabase
      .from("profiles")
      .select("id, full_name, role")
      .in("role", ["admin", "staff"])
      .order("full_name")
      .limit(300),
  ]);
  if (tables.error) logger.error("audit.tables_failed", tables.error);
  if (actors.error) logger.error("audit.actors_failed", actors.error);
  return {
    tables: (tables.data ?? []).map((row) => row.table_name),
    actors: (actors.data ?? []).map((row) => ({
      id: row.id,
      name: row.full_name || row.id.slice(0, 8),
    })),
  };
}

export async function loadAuditPage(filter: AuditFilter): Promise<AuditPage> {
  const supabase = await createGuardedClient(["admin"], { mfa: true });
  let query = supabase
    .from("audit_log")
    .select(
      "id, table_name, record_id, action, actor_id, old_data, new_data, created_at",
    )
    .order("id", { ascending: false })
    .limit(AUDIT_PAGE_SIZE + 1);
  if (filter.table) query = query.eq("table_name", filter.table);
  if (isAuditAction(filter.action)) query = query.eq("action", filter.action);
  if (filter.actorId) query = query.eq("actor_id", filter.actorId);
  if (filter.recordId) query = query.eq("record_id", filter.recordId);
  if (filter.from) {
    query = query.gte("created_at", `${filter.from}T00:00:00+07:00`);
  }
  if (filter.to) {
    const end = new Date(`${filter.to}T00:00:00+07:00`);
    end.setUTCDate(end.getUTCDate() + 1);
    query = query.lt("created_at", end.toISOString());
  }
  if (/^[0-9]{1,15}$/.test(filter.after)) query = query.lt("id", filter.after);

  const { data, error } = await query;
  if (error) {
    logger.error("audit.list_failed", error);
    return { rows: [], nextCursor: null, failed: true };
  }
  const hasMore = data.length > AUDIT_PAGE_SIZE;
  const shown = data.slice(0, AUDIT_PAGE_SIZE);

  const actorIds = [
    ...new Set(shown.map((row) => row.actor_id).filter((id) => id !== null)),
  ];
  const names = new Map<string, string>();
  if (actorIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, full_name")
      .in("id", actorIds);
    for (const profile of profiles ?? []) {
      names.set(profile.id, profile.full_name);
    }
  }

  return {
    failed: false,
    nextCursor: hasMore ? String(shown.at(-1)?.id ?? "") : null,
    rows: shown.map((row): AuditRow => ({
      id: String(row.id),
      tableName: row.table_name,
      recordId: row.record_id,
      action: row.action,
      actorId: row.actor_id,
      actorName: row.actor_id ? (names.get(row.actor_id) ?? null) : null,
      oldData: row.old_data,
      newData: row.new_data,
      createdAt: row.created_at,
    })),
  };
}
