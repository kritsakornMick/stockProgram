import { PrinterIcon, SearchIcon, TagsIcon } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { LinkButton } from "@/components/link-button";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { createGuardedClient } from "@/lib/auth";
import { formatDate, formatDateTime } from "@/lib/dates";
import { logger } from "@/lib/logger";
import { textParam } from "@/lib/search-params";

export const metadata: Metadata = { title: "ค้นหา Serial · Pinnacle Express" };

const EVENT_LABELS: Record<string, string> = {
  received: "รับเข้า",
  moved: "ย้ายตำแหน่ง",
  picked: "หยิบ",
  unpicked: "คืนจากการหยิบ",
  shipped: "ส่งออก",
  returned: "รับคืน",
  damaged: "ชำรุด",
  lost: "สูญหาย",
  found: "พบเพิ่ม",
  counted: "นับสต็อก",
};

const STATUS_LABELS: Record<string, string> = {
  in_stock: "อยู่ในสต็อก",
  picked: "หยิบแล้ว",
  shipped: "ส่งออกแล้ว",
  damaged: "ชำรุด",
  lost: "สูญหาย",
};

type HistoryEvent = {
  event: string;
  at: string;
  from_location: string | null;
  to_location: string | null;
  actor_name: string | null;
};

async function Result({ serial }: { serial: string }) {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await supabase.rpc("serial_lookup", {
    p_serial_no: serial,
  });
  if (error) {
    logger.error("serials.lookup_failed", error);
    return (
      <EmptyState icon={TagsIcon} title="ค้นหาไม่สำเร็จ กรุณาลองใหม่อีกครั้ง" />
    );
  }
  if (data.length === 0) {
    return <EmptyState icon={TagsIcon} title={`ไม่พบ Serial ${serial}`} />;
  }
  return (
    <div className="flex flex-col gap-6" data-testid="serial-results">
      {data.map((row) => (
        <section
          key={row.serial_id}
          className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 md:p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="font-mono text-lg font-bold">{row.serial_no}</p>
              <p className="text-base">
                <span className="font-mono font-semibold">{row.sku}</span>{" "}
                {row.product_name} · {row.customer_code}
              </p>
            </div>
            <LinkButton
              href={`/labels/serials?numbers=${encodeURIComponent(row.serial_no)}`}
              variant="secondary"
              prefetch={false}
            >
              <PrinterIcon aria-hidden="true" />
              พิมพ์ฉลาก
            </LinkButton>
          </div>
          <dl className="grid gap-3 sm:grid-cols-4">
            <div>
              <dt className="text-[13px] text-muted-foreground">สถานะ</dt>
              <dd className="text-base font-semibold">
                {STATUS_LABELS[row.status] ?? row.status}
              </dd>
            </div>
            <div>
              <dt className="text-[13px] text-muted-foreground">ตำแหน่ง</dt>
              <dd className="font-mono text-base">
                {row.location_code ?? "-"}
              </dd>
            </div>
            <div>
              <dt className="text-[13px] text-muted-foreground">ล็อต</dt>
              <dd className="font-mono text-base">{row.lot_no ?? "-"}</dd>
            </div>
            <div>
              <dt className="text-[13px] text-muted-foreground">BBD</dt>
              <dd className="text-base">{formatDate(row.expiry_date)}</dd>
            </div>
          </dl>
          <h2 className="text-lg font-semibold">ประวัติ</h2>
          <ol className="flex flex-col gap-1">
            {((row.history ?? []) as unknown as HistoryEvent[]).map(
              (event, index) => (
                <li
                  key={index}
                  className="flex flex-wrap justify-between gap-2 rounded-md border border-border p-2.5 text-base"
                >
                  <span className="font-semibold">
                    {EVENT_LABELS[event.event] ?? event.event}
                  </span>
                  <span className="font-mono">
                    {event.from_location ?? ""}
                    {event.from_location && event.to_location ? " → " : ""}
                    {event.to_location ?? ""}
                  </span>
                  <span className="text-muted-foreground">
                    {formatDateTime(event.at)}
                    {event.actor_name ? ` · ${event.actor_name}` : ""}
                  </span>
                </li>
              ),
            )}
          </ol>
        </section>
      ))}
    </div>
  );
}

async function ResultFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/serials">["searchParams"];
}) {
  const serial = textParam((await searchParams).q, 100);
  if (!serial) {
    return (
      <EmptyState
        icon={TagsIcon}
        title="พิมพ์หรือสแกน Serial เพื่อดูตำแหน่งและประวัติ"
      />
    );
  }
  return <Result serial={serial} />;
}

export default function SerialsPage(props: PageProps<"/serials">) {
  return (
    <>
      <PageHeader
        title="ค้นหา Serial"
        description="ดูว่า Serial อยู่ที่ไหน สถานะอะไร และเคยผ่านอะไรมาบ้าง"
      />
      <form
        method="get"
        action="/serials"
        className="mb-4 flex max-w-xl items-end gap-3"
      >
        <label className="flex flex-1 flex-col gap-1.5 text-base font-semibold">
          Serial
          <Input name="q" autoComplete="off" className="font-mono" />
        </label>
        <Button type="submit" variant="secondary">
          <SearchIcon aria-hidden="true" />
          ค้นหา
        </Button>
      </form>
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <ResultFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
