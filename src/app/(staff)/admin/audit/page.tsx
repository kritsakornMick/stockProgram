import { HistoryIcon, SearchIcon } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { NativeSelect } from "@/components/form-controls";
import { LinkButton } from "@/components/link-button";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AUDIT_ACTIONS,
  actionLabel,
  isAuditAction,
  tableLabel,
} from "@/features/audit/labels";
import {
  loadAuditOptions,
  loadAuditPage,
  type AuditRow,
} from "@/features/audit/queries";
import { diffAudit } from "@/lib/audit-diff";
import { formatDateTime } from "@/lib/dates";
import {
  dateParam,
  textParam,
  uuidParam,
  type RawParams,
} from "@/lib/search-params";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "ประวัติการแก้ไข · Pinnacle Express",
};

const ACTION_CLASSES: Record<string, string> = {
  INSERT: "bg-success-soft text-success-soft-foreground",
  UPDATE: "bg-info-soft text-info-soft-foreground",
  DELETE: "bg-danger-soft text-danger-soft-foreground",
  EXPORT: "bg-muted text-charcoal",
};

function DiffTable({ row }: { row: AuditRow }) {
  const entries = diffAudit(row.oldData, row.newData);
  if (entries.length === 0) {
    return <p className="text-sm text-muted-foreground">ไม่มีรายละเอียด</p>;
  }
  const isUpdate = row.action === "UPDATE";
  return (
    <table className="w-full text-left text-[13px]" data-testid="audit-diff">
      <caption className="sr-only">รายละเอียดการเปลี่ยนแปลง</caption>
      <thead>
        <tr className="bg-muted">
          <th scope="col" className="px-2 py-1.5">
            ฟิลด์
          </th>
          {row.action === "EXPORT" ? null : (
            <th scope="col" className="px-2 py-1.5">
              ก่อน
            </th>
          )}
          <th scope="col" className="px-2 py-1.5">
            {row.action === "EXPORT" ? "ค่า" : "หลัง"}
          </th>
        </tr>
      </thead>
      <tbody>
        {entries.map((entry) => {
          const highlight = isUpdate && entry.changed;
          return (
            <tr
              key={entry.key}
              data-changed={highlight ? "true" : undefined}
              className={cn(
                "border-t border-border align-top",
                highlight && "bg-primary-soft font-semibold",
              )}
            >
              <td className="px-2 py-1.5 font-mono">
                {entry.key}
                {highlight ? (
                  <span className="ml-1 rounded-sm bg-primary px-1 text-[11px] font-semibold text-primary-foreground">
                    เปลี่ยน
                  </span>
                ) : null}
              </td>
              {row.action === "EXPORT" ? null : (
                <td className="px-2 py-1.5 font-mono break-all">
                  {entry.before ?? "—"}
                </td>
              )}
              <td className="px-2 py-1.5 font-mono break-all">
                {entry.after ?? "—"}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function AuditItem({ row }: { row: AuditRow }) {
  const isExport = row.action === "EXPORT";
  return (
    <li
      className="rounded-xl border border-border bg-card"
      data-testid="audit-row"
      data-table={row.tableName}
      data-action={row.action}
    >
      <details>
        <summary className="flex min-h-12 cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2">
          <span className="text-[13px] text-muted-foreground tabular-nums">
            {formatDateTime(row.createdAt)}
          </span>
          <span
            className={cn(
              "rounded-sm px-2 py-0.5 text-[13px] font-semibold",
              ACTION_CLASSES[row.action] ?? "bg-muted",
            )}
          >
            {actionLabel(row.action)}
          </span>
          <span className="text-base font-semibold">
            {isExport ? "รายงาน" : tableLabel(row.tableName)}
          </span>
          <span className="font-mono text-[13px] break-all">
            {row.recordId}
          </span>
          <span className="ml-auto text-[13px] text-muted-foreground">
            {row.actorName ?? (row.actorId ? row.actorId.slice(0, 8) : "ระบบ")}
          </span>
        </summary>
        <div className="overflow-x-auto border-t border-border p-3">
          <DiffTable row={row} />
        </div>
      </details>
    </li>
  );
}

async function AuditList({ params }: { params: RawParams }) {
  await connection();
  const tableText = textParam(params.table, 80);
  const actionText = textParam(params.action, 10);
  const filter = {
    table: /^[a-z_]{1,63}$/.test(tableText) ? tableText : "",
    action: isAuditAction(actionText) ? actionText : "",
    actorId: uuidParam(params.actor),
    recordId: textParam(params.record, 100),
    from: dateParam(params.from, ""),
    to: dateParam(params.to, ""),
    after: textParam(params.after, 16),
  };
  const [options, page] = await Promise.all([
    loadAuditOptions(),
    loadAuditPage(filter),
  ]);

  const base = new URLSearchParams();
  if (filter.table) base.set("table", filter.table);
  if (filter.action) base.set("action", filter.action);
  if (filter.actorId) base.set("actor", filter.actorId);
  if (filter.recordId) base.set("record", filter.recordId);
  if (filter.from) base.set("from", filter.from);
  if (filter.to) base.set("to", filter.to);
  const next = new URLSearchParams(base);
  if (page.nextCursor) next.set("after", page.nextCursor);

  return (
    <div className="flex flex-col gap-4">
      <form
        method="get"
        action="/admin/audit"
        className="grid gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-3 lg:grid-cols-[1.2fr_1fr_1.2fr_1.2fr_1fr_1fr_auto] lg:items-end"
      >
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          ข้อมูลที่แก้
          <NativeSelect name="table" defaultValue={filter.table}>
            <option value="">ทั้งหมด</option>
            {options.tables.map((table) => (
              <option key={table} value={table}>
                {tableLabel(table)}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          การกระทำ
          <NativeSelect name="action" defaultValue={filter.action}>
            {AUDIT_ACTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          ผู้ทำรายการ
          <NativeSelect name="actor" defaultValue={filter.actorId}>
            <option value="">ทั้งหมด</option>
            {options.actors.map((actor) => (
              <option key={actor.id} value={actor.id}>
                {actor.name}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          รหัสรายการ (record id)
          <Input
            name="record"
            defaultValue={filter.recordId}
            className="font-mono"
            autoComplete="off"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          ตั้งแต่วันที่
          <Input name="from" type="date" defaultValue={filter.from} />
        </label>
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          ถึงวันที่
          <Input name="to" type="date" defaultValue={filter.to} />
        </label>
        <Button type="submit" variant="secondary">
          <SearchIcon aria-hidden="true" />
          ค้นหา
        </Button>
      </form>

      {page.failed ? (
        <EmptyState
          icon={HistoryIcon}
          title="โหลดประวัติไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
        />
      ) : page.rows.length === 0 ? (
        <EmptyState
          icon={HistoryIcon}
          title="ไม่พบประวัติตามเงื่อนไขที่เลือก"
        />
      ) : (
        <>
          <ul className="flex flex-col gap-2" data-testid="audit-list">
            {page.rows.map((row) => (
              <AuditItem key={row.id} row={row} />
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3">
            {filter.after ? (
              <LinkButton
                href={`/admin/audit?${base}`}
                variant="secondary"
                prefetch={false}
              >
                กลับไปหน้าแรกของรายการ
              </LinkButton>
            ) : (
              <span />
            )}
            {page.nextCursor ? (
              <LinkButton
                href={`/admin/audit?${next}`}
                variant="secondary"
                prefetch={false}
                data-testid="audit-next"
              >
                หน้าถัดไป
              </LinkButton>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

async function AuditFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/admin/audit">["searchParams"];
}) {
  return <AuditList params={await searchParams} />;
}

export default function AuditPage(props: PageProps<"/admin/audit">) {
  return (
    <>
      <PageHeader title="ประวัติการแก้ไข" />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <AuditFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
