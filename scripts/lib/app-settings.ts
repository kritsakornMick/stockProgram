import type pg from "pg";

// Owner-editable switches live in public.app_settings (feature_*, serial_default_new_products).
// Scripts and tests that need a switch in a known position change it for a while and put it back
// (dev database only: the callers run assertDevEnvironment() first).
//
// The change runs in one transaction with triggers off for that transaction only
// (session_replication_role = replica), like the E2E clean-up does, for two reasons:
//  * the guard that refuses to switch lots or serials off while stock of such products exists
//    (FEATURE_IN_USE) must not block putting a switch back after a test created that stock;
//  * the audit trigger would stamp updated_by with null and erase who last edited the setting.
// The table constraints still apply, so a value of the wrong type is rejected.

// The tests are written for these switches ON and must not depend on what the owner switched off
// under /admin/settings while trying the app (the same idea as the pinned settings at the end of
// supabase/tests/_helpers.sql). Serial numbers are NOT in the list: they are off in the dev
// database (owner decision 2026-10-13) and the tests that need them switch them on themselves.
// Orders, counts, billing, pack sizes and the advanced tools are off in the dev database (simple flow) and ARE in the
// list: the specs and the concurrency tests of those features need them on.
export const PINNED_FEATURES = {
  feature_lots: true,
  feature_invoice_receiving: true,
  feature_portal: true,
  feature_orders: true,
  feature_counts: true,
  feature_billing: true,
  feature_pack_sizes: true,
  feature_advanced_tools: true,
  feature_consumers: true,
};

// Sets the setting and returns the value it had (undefined when the row did not exist).
export async function setAppSetting(
  db: pg.Client,
  key: string,
  value: unknown,
): Promise<unknown> {
  await db.query("begin");
  try {
    await db.query("set local session_replication_role = replica");
    const { rows } = await db.query<{ value: unknown }>(
      "select value from public.app_settings where key = $1",
      [key],
    );
    const previous = rows[0]?.value;
    if (rows.length > 0) {
      await db.query(
        "update public.app_settings set value = $2::jsonb where key = $1",
        [key, JSON.stringify(value)],
      );
    } else {
      await db.query(
        "insert into public.app_settings (key, value) values ($1, $2::jsonb)",
        [key, JSON.stringify(value)],
      );
    }
    await db.query("commit");
    return previous;
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

// Puts a setting back: a row that did not exist before is removed again.
export async function restoreAppSetting(
  db: pg.Client,
  key: string,
  previous: unknown,
): Promise<void> {
  if (previous !== undefined) {
    await setAppSetting(db, key, previous);
    return;
  }
  await db.query("begin");
  try {
    await db.query("set local session_replication_role = replica");
    await db.query("delete from public.app_settings where key = $1", [key]);
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

// Runs `work` with the given settings, then puts every one back, even when `work` throws.
export async function withAppSettings<T>(
  db: pg.Client,
  settings: Record<string, unknown>,
  work: () => Promise<T>,
): Promise<T> {
  const previous = new Map<string, unknown>();
  try {
    for (const [key, value] of Object.entries(settings)) {
      previous.set(key, await setAppSetting(db, key, value));
    }
    return await work();
  } finally {
    for (const [key, before] of previous) {
      await restoreAppSetting(db, key, before);
    }
  }
}
