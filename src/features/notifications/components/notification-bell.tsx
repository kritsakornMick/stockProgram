"use client";

import { BellIcon, CheckCheckIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import {
  loadNotificationsAction,
  markNotificationsReadAction,
} from "@/features/notifications/actions";
import type {
  NotificationItem,
  NotificationsData,
} from "@/features/notifications/types";
import { formatDateTime } from "@/lib/dates";
import { useLiveQuery } from "@/lib/realtime/use-live-query";
import { cn } from "@/lib/utils";

// The bell in the header of staff and customers (docs/phase-3 B5): the unread count follows the
// notifications table live (row-level security limits what each user receives), the dropdown has
// "อ่านทั้งหมด" and a link to the product. It opens inline under the button, not in a modal.
export function NotificationBell({
  initialData,
  audience,
  tone = "light",
}: {
  initialData: NotificationsData;
  audience: "staff" | "customer";
  tone?: "light" | "dark";
}) {
  const live = useLiveQuery<NotificationsData>({
    key: `bell:${audience}`,
    fetcher: loadNotificationsAction,
    initialData,
    subscriptions: [{ table: "notifications" }],
  });
  const [data, setData] = useState<NotificationsData | null>(null);
  // A result of "mark as read" shows at once; the next live fetch replaces it.
  const shown = data ?? live.data;
  const [shownBase, setShownBase] = useState(live.data);
  if (live.data !== shownBase) {
    setShownBase(live.data);
    setData(null);
  }

  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function mark(ids: string[] | null) {
    setBusy(true);
    const result = await markNotificationsReadAction({ ids });
    setBusy(false);
    if (result.ok) setData(result.data);
  }

  function linkFor(item: NotificationItem): string | null {
    if (audience === "staff") {
      return item.productId ? `/products/${item.productId}` : null;
    }
    return item.sku
      ? `/portal?tab=stock&q=${encodeURIComponent(item.sku)}`
      : null;
  }

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls="notification-panel"
        data-testid="notification-bell"
        className={cn(
          "relative inline-flex h-11 items-center gap-2 rounded-md border px-3 text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring",
          tone === "dark"
            ? "border-sidebar-border bg-transparent text-sidebar-foreground hover:bg-sidebar-accent"
            : "border-border bg-card hover:bg-muted",
        )}
      >
        <BellIcon className="size-5" aria-hidden="true" />
        <span className="hidden sm:inline">แจ้งเตือน</span>
        <span
          data-testid="notification-count"
          data-count={shown.unread}
          aria-label={`ยังไม่ได้อ่าน ${shown.unread} รายการ`}
          className={cn(
            "inline-flex min-w-6 items-center justify-center rounded-sm px-1.5 text-[13px] leading-6 font-bold tabular-nums",
            shown.unread > 0
              ? "bg-primary text-primary-foreground"
              : "bg-muted text-muted-foreground",
          )}
        >
          {shown.unread > 99 ? "99+" : shown.unread}
        </span>
      </button>

      {open ? (
        <div
          id="notification-panel"
          data-testid="notification-panel"
          className="fixed inset-x-3 top-[4.5rem] z-50 flex max-h-[70dvh] flex-col rounded-xl border border-border bg-popover text-popover-foreground shadow-[0_8px_24px_rgb(0_0_0/0.12)] sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:w-[26rem]"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
            <h2 className="text-lg font-semibold">การแจ้งเตือน</h2>
            <button
              type="button"
              onClick={() => mark(null)}
              disabled={busy || shown.unread === 0}
              data-testid="notification-read-all"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-base font-semibold text-info outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              <CheckCheckIcon className="size-5" aria-hidden="true" />
              อ่านทั้งหมด
            </button>
          </div>
          {shown.items.length === 0 ? (
            <p className="px-4 py-8 text-center text-base text-muted-foreground">
              ยังไม่มีการแจ้งเตือน
            </p>
          ) : (
            <ul className="overflow-y-auto">
              {shown.items.map((item) => {
                const href = linkFor(item);
                return (
                  <li
                    key={item.id}
                    data-testid="notification-item"
                    data-read={item.isRead ? "true" : "false"}
                    className={cn(
                      "flex flex-col gap-1 border-b border-border px-4 py-3 last:border-b-0",
                      !item.isRead && "bg-primary-soft",
                    )}
                  >
                    <span className="text-base font-semibold">
                      {item.title}
                    </span>
                    <span className="text-[14px]">{item.body}</span>
                    <span className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted-foreground">
                      <span className="tabular-nums">
                        {formatDateTime(item.createdAt)}
                      </span>
                      <span className="flex items-center gap-3">
                        {href ? (
                          <Link
                            href={href}
                            onClick={() => {
                              setOpen(false);
                              if (!item.isRead) void mark([item.id]);
                            }}
                            className="min-h-11 content-center text-base font-semibold text-info hover:underline"
                          >
                            {audience === "staff" ? "ดูสินค้า" : "ดูสต็อก"}
                          </Link>
                        ) : null}
                        {!item.isRead ? (
                          <button
                            type="button"
                            onClick={() => mark([item.id])}
                            disabled={busy}
                            className="min-h-11 text-base font-semibold text-info hover:underline disabled:opacity-50"
                          >
                            อ่านแล้ว
                          </button>
                        ) : null}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
