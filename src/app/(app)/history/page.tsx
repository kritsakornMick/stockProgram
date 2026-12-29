import { HistoryIcon } from "lucide-react";
import type { Metadata } from "next";

import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { NativeSelect } from "@/components/form-controls";
import { movementColumns } from "@/components/movement-columns";
import { PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { ReportFilter } from "@/components/report-filter";
import { Input } from "@/components/ui/input";
import { requireUser } from "@/lib/auth";
import { KIND_LABELS } from "@/lib/kinds";
import {
  hrefWith,
  kindParam,
  numberParam,
  rangeParams,
  textParam,
} from "@/lib/params";
import { listCategories, listMovements } from "@/lib/queries";

export const metadata: Metadata = { title: "ประวัติ" };

const PAGE_SIZE = 50;

export default async function HistoryPage({
  searchParams,
}: PageProps<"/history">) {
  await requireUser();
  const raw = await searchParams;
  const range = rangeParams(raw);
  const kind = kindParam(raw.kind);
  const category = numberParam(raw.category, 1, 1000);
  const q = textParam(raw.q);
  const page = numberParam(raw.page, 1, 10_000) ?? 1;
  const [categories, rows] = await Promise.all([
    listCategories(),
    listMovements(
      { ...range, kind, categoryId: category, q },
      { size: PAGE_SIZE, number: page },
    ),
  ]);
  const others = { kind, category, q };

  return (
    <>
      <PageHeader
        title="ประวัติ"
        description="ทุกรายการที่รับเข้า เบิกออก และปรับยอด"
        actions={
          <ExportButton
            href={hrefWith("/api/export/history", { ...range, ...others })}
          />
        }
      />
      <ReportFilter path="/history" params={others} {...range}>
        <NativeSelect
          name="kind"
          defaultValue={kind ?? ""}
          aria-label="ประเภท"
          className="w-auto"
        >
          <option value="">ทุกประเภท</option>
          {Object.entries(KIND_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          name="category"
          defaultValue={category ?? ""}
          aria-label="หัวข้อ"
          className="w-auto max-w-full"
        >
          <option value="">ทุกหัวข้อ</option>
          {categories.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </NativeSelect>
        <Input
          name="q"
          defaultValue={q}
          placeholder="สินค้า เลขที่ หรือผู้รับ"
          aria-label="ค้นหา"
          autoComplete="off"
          className="max-w-xs flex-1 basis-48"
        />
      </ReportFilter>
      {rows.length === 0 ? (
        <EmptyState
          icon={HistoryIcon}
          title="ไม่มีรายการในช่วงที่เลือก"
          description="ลองเลือกช่วงวันที่ให้กว้างขึ้น"
        />
      ) : (
        <DataTable
          caption="ประวัติการเคลื่อนไหวสต็อก"
          columns={movementColumns({ product: true })}
          rows={rows.slice(0, PAGE_SIZE)}
          getRowKey={(row) => String(row.id)}
        />
      )}
      <Pager
        path="/history"
        params={{ ...range, ...others }}
        page={page}
        hasNext={rows.length > PAGE_SIZE}
      />
    </>
  );
}
