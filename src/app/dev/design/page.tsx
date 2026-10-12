import {
  PackageIcon,
  PlusIcon,
  ScanLineIcon,
  SearchIcon,
  Trash2Icon,
} from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import {
  CheckboxField,
  FormField,
  NativeSelect,
} from "@/components/form-controls";
import { KpiCard } from "@/components/kpi-card";
import { PageHeader } from "@/components/page-header";
import { ResultBand, ScanLayout } from "@/components/scan-layout";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { serverEnv } from "@/lib/env.server";
import { STATUS_MAP, formatSignedQuantity, type StatusKey } from "@/lib/status";

export const metadata: Metadata = {
  title: "Design system · Pinnacle Express",
};

const SWATCHES: { name: string; className: string }[] = [
  { name: "background", className: "bg-background" },
  { name: "foreground", className: "bg-foreground" },
  { name: "card", className: "bg-card" },
  { name: "muted", className: "bg-muted" },
  { name: "border", className: "bg-border" },
  { name: "primary (teal)", className: "bg-primary" },
  { name: "primary-hover", className: "bg-primary-hover" },
  { name: "primary-soft", className: "bg-primary-soft" },
  { name: "sidebar", className: "bg-sidebar" },
  { name: "charcoal", className: "bg-charcoal" },
  { name: "success", className: "bg-success" },
  { name: "success-soft", className: "bg-success-soft" },
  { name: "danger", className: "bg-danger" },
  { name: "danger-soft", className: "bg-danger-soft" },
  { name: "warning (yellow)", className: "bg-warning" },
  { name: "warning-soft", className: "bg-warning-soft" },
  { name: "info", className: "bg-info" },
  { name: "info-soft", className: "bg-info-soft" },
  { name: "brand (logo teal)", className: "bg-brand" },
  { name: "bronze (accent)", className: "bg-bronze" },
  { name: "bronze-strong", className: "bg-bronze-strong" },
  { name: "bronze-soft", className: "bg-bronze-soft" },
  { name: "accent-line (orange)", className: "bg-accent-line" },
];

const TYPE_SCALE: { name: string; className: string; sample: string }[] = [
  {
    name: "display 40/700",
    className: "text-[40px] font-bold",
    sample: "1,234",
  },
  {
    name: "scan-qty 56/700",
    className: "text-[56px] font-bold",
    sample: "+24",
  },
  { name: "h1 28/700", className: "text-[28px] font-bold", sample: "ชื่อหน้า" },
  {
    name: "h2 22/600",
    className: "text-[22px] font-semibold",
    sample: "หัวข้อส่วน",
  },
  {
    name: "h3 18/600",
    className: "text-lg font-semibold",
    sample: "หัวข้อการ์ด",
  },
  {
    name: "body 16/400",
    className: "text-base",
    sample: "ข้อความทั่วไปบนหน้าจอ อ่านง่ายในที่แสงน้อย",
  },
  {
    name: "table 14/400",
    className: "text-[14px]",
    sample: "ข้อมูลในตาราง (เฉพาะเดสก์ท็อป)",
  },
  {
    name: "caption 13/500",
    className: "text-[13px] font-medium",
    sample: "ป้ายกำกับและข้อมูลเสริม",
  },
  {
    name: "mono 500",
    className: "font-mono",
    sample: "90010001 · P-ABCD1234 · A-01-01",
  },
];

type SampleRow = { sku: string; name: string; qty: number; move: number };
const SAMPLE_ROWS: SampleRow[] = [
  {
    sku: "90010001",
    name: "อาหารแมวชนิดเม็ด สูตรแซลมอน 400 ก. (ตัวอย่าง)",
    qty: 1240,
    move: 24,
  },
  {
    sku: "90020001",
    name: "อาหารแมวชนิดเปียก สูตรทูน่า 70 ก. (ตัวอย่าง)",
    qty: 9800,
    move: -48,
  },
  {
    sku: "90040002",
    name: "อาหารสุนัขชนิดเม็ด สูตรไก่และข้าว 8 กก. (ตัวอย่าง)",
    qty: 56,
    move: 0,
  },
];

const SAMPLE_COLUMNS: Column<SampleRow>[] = [
  { key: "sku", header: "รหัสสินค้า", cell: (row) => row.sku, mono: true },
  { key: "name", header: "ชื่อสินค้า", cell: (row) => row.name },
  {
    key: "qty",
    header: "คงเหลือ (EA)",
    cell: (row) => row.qty.toLocaleString("th-TH"),
    align: "right",
  },
  {
    key: "move",
    header: "เคลื่อนไหว",
    align: "right",
    cell: (row) => {
      const { text, className } = formatSignedQuantity(row.move);
      return <span className={className}>{text}</span>;
    },
  },
];

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-[22px] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

// Living style guide (docs/DESIGN.md §9). Not available in production.
export default function DesignPage() {
  if (serverEnv.APP_ENV === "production") notFound();

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-8 p-4 md:p-6">
      <PageHeader
        title="Design system: Pinnacle theme"
        description="หน้านี้แสดงสี ตัวอักษร และส่วนประกอบทั้งหมด ใช้ตรวจว่าหน้าอื่นยังเป็นแบบเดียวกัน"
      />

      <Section title="สี (tokens)">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {SWATCHES.map(({ name, className }) => (
            <div key={name} className="flex flex-col gap-1.5">
              <div
                className={`h-14 rounded-md border border-border ${className}`}
              />
              <span className="text-[13px] font-medium">{name}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="ตัวอักษร">
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 md:p-5">
          {TYPE_SCALE.map(({ name, className, sample }) => (
            <div
              key={name}
              className="flex flex-col gap-0.5 border-b border-border pb-2 last:border-b-0 last:pb-0 md:flex-row md:items-baseline md:gap-4"
            >
              <span className="w-40 shrink-0 text-[13px] text-muted-foreground">
                {name}
              </span>
              <span className={className}>{sample}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="ปุ่ม">
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4 md:p-5">
          <Button>
            <PlusIcon aria-hidden="true" />
            ปุ่มหลัก (สีเหลืองอำพัน)
          </Button>
          <Button variant="secondary">
            <SearchIcon aria-hidden="true" />
            ปุ่มรอง
          </Button>
          <Button variant="ghost">
            <ScanLineIcon aria-hidden="true" />
            ปุ่มแถบเครื่องมือ
          </Button>
          <Button variant="destructive">
            <Trash2Icon aria-hidden="true" />
            ปิดใช้งาน
          </Button>
          <Button variant="danger">ยืนยันปิดใช้งาน</Button>
          <Button disabled>ปิดอยู่</Button>
          <Button size="sm" variant="secondary">
            ปุ่มเล็ก (ในตาราง)
          </Button>
          <Button size="lg">ปุ่มหน้าสแกน 56px</Button>
        </div>
      </Section>

      <Section title="ช่องกรอกข้อมูล">
        <div className="grid gap-4 rounded-xl border border-border bg-card p-4 md:grid-cols-2 md:p-5">
          <FormField
            label="ชื่อสินค้า"
            htmlFor="demo-name"
            hint="ข้อความช่วยเหลืออยู่ใต้ช่อง"
          >
            <Input id="demo-name" defaultValue="อาหารแมว" />
          </FormField>
          <FormField
            label="รหัสสินค้า (Material Code)"
            htmlFor="demo-sku"
            error="กรุณากรอกรหัสสินค้า"
          >
            <Input id="demo-sku" aria-invalid className="font-mono" />
          </FormField>
          <FormField label="บทบาท" htmlFor="demo-role">
            <NativeSelect id="demo-role" defaultValue="staff">
              <option value="admin">ผู้ดูแลระบบ</option>
              <option value="staff">พนักงานคลัง</option>
            </NativeSelect>
          </FormField>
          <CheckboxField
            id="demo-check"
            name="demo"
            label="ติดตามล็อตและวันหมดอายุ"
            hint="เปิดเมื่อสินค้ามี BBD"
            defaultChecked
          />
          <FormField
            label="ช่องสแกน (56px, mono)"
            htmlFor="demo-scan"
            className="md:col-span-2"
          >
            <Input
              id="demo-scan"
              inputSize="lg"
              className="font-mono"
              placeholder="สแกนหรือพิมพ์รหัส"
            />
          </FormField>
        </div>
      </Section>

      <Section title="ป้ายสถานะ (ไอคอน + ข้อความ + สี)">
        <div className="flex flex-wrap gap-2 rounded-xl border border-border bg-card p-4 md:p-5">
          {(Object.keys(STATUS_MAP) as StatusKey[]).map((status) => (
            <StatusBadge key={status} status={status} />
          ))}
        </div>
        <div className="flex flex-wrap gap-2 rounded-xl border border-border bg-card p-4 md:p-5">
          <StatusBadge status="order.picking" size="scan" />
          <StatusBadge status="order.shipped" size="scan" />
          <StatusBadge status="overdue" size="scan" />
        </div>
      </Section>

      <Section title="การ์ดตัวเลข (KPI)">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard label="สินค้าทั้งหมด" value="1,248" hint="รายการ" />
          <KpiCard label="ออเดอร์วันนี้" value="86" />
          <KpiCard label="ใกล้หมด" value="7" danger hint="ต่ำกว่าจุดสั่งซื้อ" />
          <KpiCard label="เกินกำหนด" value="3" danger />
        </div>
      </Section>

      <Section title="ตาราง (มือถือจะเป็นการ์ดเรียงซ้อน)">
        <DataTable
          caption="ตัวอย่างตารางสินค้า"
          columns={SAMPLE_COLUMNS}
          rows={SAMPLE_ROWS}
          getRowKey={(row) => row.sku}
        />
      </Section>

      <Section title="หน้าสแกน (แถบผลลัพธ์)">
        <div className="grid gap-4 md:grid-cols-2">
          <ScanLayout
            context="ใบรับ GR-2026-0001"
            chip="RECEIVING"
            scanInput={
              <Input
                inputSize="lg"
                className="font-mono"
                placeholder="สแกนรหัสสินค้า"
                aria-label="ช่องสแกน"
              />
            }
            result={
              <ResultBand tone="success">รับเข้า +5 · คงเหลือ 25</ResultBand>
            }
            action={
              <Button size="lg" className="h-16 w-full">
                ยืนยันรับเข้า
              </Button>
            }
          >
            <div className="rounded-md border border-border bg-card p-3">
              <p className="font-semibold">
                อาหารแมวชนิดเม็ด สูตรแซลมอน 400 ก.
              </p>
              <p className="font-mono text-[13px] text-muted-foreground">
                90010001 · ล็อต SMP-2026-10
              </p>
            </div>
          </ScanLayout>
          <div className="flex flex-col gap-3">
            <ResultBand tone="danger">ไม่พบรหัสนี้ในระบบ</ResultBand>
            <ResultBand tone="warning">
              สินค้านี้ใกล้หมดอายุ กรุณายืนยัน
            </ResultBand>
            <ResultBand tone="success">สแกนสำเร็จ</ResultBand>
          </div>
        </div>
      </Section>

      <Section title="สถานะว่าง และ โครงระหว่างโหลด">
        <div className="grid gap-4 md:grid-cols-2">
          <EmptyState
            icon={PackageIcon}
            title="ยังไม่มีสินค้า"
            action={
              <Button>
                <PlusIcon aria-hidden="true" />
                เพิ่มสินค้า
              </Button>
            }
          />
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        </div>
      </Section>
    </main>
  );
}
