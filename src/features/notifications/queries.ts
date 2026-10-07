import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import type {
  NotificationItem,
  NotificationsData,
} from "@/features/notifications/types";
import type { Database } from "@/types/database";

const payloadSchema = z.object({
  product_id: z.string().optional(),
  sku: z.string().optional(),
});

// Reads the bell with the caller's own client. Returns null when something fails.
export async function loadNotifications(
  supabase: SupabaseClient<Database>,
): Promise<NotificationsData | null> {
  const [count, list] = await Promise.all([
    supabase.rpc("my_unread_notification_count"),
    supabase.rpc("my_notifications", { p_limit: 20 }),
  ]);
  if (count.error || list.error || typeof count.data !== "number") return null;

  const items: NotificationItem[] = list.data.map((row) => {
    const payload = payloadSchema.safeParse(row.payload);
    return {
      id: row.id,
      type: row.type,
      title: row.title,
      body: row.body,
      createdAt: row.created_at,
      isRead: row.is_read,
      productId: payload.success ? (payload.data.product_id ?? null) : null,
      sku: payload.success ? (payload.data.sku ?? null) : null,
    };
  });
  return { unread: count.data, items };
}
