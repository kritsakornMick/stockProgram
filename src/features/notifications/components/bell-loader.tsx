import { Suspense } from "react";

import { NotificationBell } from "@/features/notifications/components/notification-bell";
import { loadNotifications } from "@/features/notifications/queries";
import { createClient } from "@/lib/supabase/server";

async function Bell({
  audience,
  tone,
}: {
  audience: "staff" | "customer";
  tone: "light" | "dark";
}) {
  // The shells only render for a signed-in user of the right role (the layout checked it).
  const supabase = await createClient();
  const data = await loadNotifications(supabase);
  if (!data) return null;
  return (
    <NotificationBell initialData={data} audience={audience} tone={tone} />
  );
}

// The bell for the header of the staff and portal shells. It loads at request time behind its own
// Suspense boundary, so the header never waits for it.
export function NotificationBellLoader({
  audience,
  tone = "light",
}: {
  audience: "staff" | "customer";
  tone?: "light" | "dark";
}) {
  return (
    <Suspense fallback={<div className="h-11 w-24" aria-hidden="true" />}>
      <Bell audience={audience} tone={tone} />
    </Suspense>
  );
}
