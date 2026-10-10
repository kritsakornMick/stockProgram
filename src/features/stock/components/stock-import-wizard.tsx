"use client";

import {
  CheckCircle2Icon,
  DownloadIcon,
  FileCheck2Icon,
  UploadIcon,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import {
  FormField,
  FormMessage,
  NativeSelect,
} from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { useOnline } from "@/lib/realtime/online";
import { Input } from "@/components/ui/input";
import type { CustomerOption } from "@/features/customers/queries";
import type { WarehouseOption } from "@/features/stock/queries";
import { cn } from "@/lib/utils";

type PreviewRow = {
  row: number;
  sku: string;
  qty: number | null;
  uom: string | null;
  lotNo: string | null;
  expiryDate: string | null;
  locationCode: string | null;
  unitCost: string | null;
  costUom: string | null;
  errors: string[];
};

type Preview = {
  total: number;
  valid: number;
  errorCount: number;
  headerErrors: string[];
  rows: PreviewRow[];
};

type Result = {
  receiptId: string;
  receiptNo: string;
  rows: number;
  qtyEa: number;
};

// Opening-stock import (docs/phase-2 B6): download the template, upload, see the bad rows with
// their row numbers, fix the file and check again, then import. The same file is sent for the
// check and for the import, with one idempotency key per chosen file, so a double click or a
// retry never imports twice. The import is all or nothing.
export function StockImportWizard({
  customers,
  warehouses,
  today,
}: {
  customers: CustomerOption[];
  warehouses: WarehouseOption[];
  today: string;
}) {
  const [customerId, setCustomerId] = useState("");
  const online = useOnline();
  const [warehouseId, setWarehouseId] = useState(
    warehouses.length === 1 ? (warehouses[0]?.id ?? "") : "",
  );
  const [invoice, setInvoice] = useState("");
  const [activity, setActivity] = useState("");
  const [receivedDate, setReceivedDate] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [message, setMessage] = useState<{
    text: string;
    detail?: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  function body(): FormData {
    const form = new FormData();
    form.set("kind", "import");
    form.set("customerId", customerId);
    form.set("warehouseId", warehouseId);
    form.set("supplierInvoiceNo", invoice);
    form.set("activityRef", activity);
    form.set("receivedDate", receivedDate);
    form.set("idempotencyKey", idempotencyKey);
    if (file) form.set("file", file);
    return form;
  }

  async function post(url: string) {
    const response = await fetch(url, { method: "POST", body: body() });
    const json: unknown = await response.json().catch(() => null);
    return { response, json: (json ?? {}) as Record<string, unknown> };
  }

  async function check() {
    if (!customerId || !warehouseId || !file) {
      setMessage({ text: "กรุณาเลือกเจ้าของสินค้า คลัง และไฟล์ก่อน" });
      return;
    }
    setBusy(true);
    setMessage(null);
    setResult(null);
    try {
      const { response, json } = await post("/api/stock/lines/preview");
      if (!response.ok || json.ok !== true) {
        setPreview(null);
        setMessage({
          text: String(json.error ?? "ตรวจไฟล์ไม่สำเร็จ กรุณาลองใหม่"),
        });
        return;
      }
      setPreview(json as unknown as Preview);
    } catch {
      setMessage({ text: "เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่" });
    } finally {
      setBusy(false);
    }
  }

  async function runImport() {
    setBusy(true);
    setMessage(null);
    try {
      const { response, json } = await post("/api/stock/import/commit");
      if (!response.ok || json.ok !== true) {
        setMessage({
          text: String(json.error ?? "นำเข้าไม่สำเร็จ ไม่มีข้อมูลถูกบันทึก"),
          detail: typeof json.detail === "string" ? json.detail : undefined,
        });
        return;
      }
      setResult({
        receiptId: String(json.receiptId),
        receiptNo: String(json.receiptNo),
        rows: Number(json.rows),
        qtyEa: Number(json.qtyEa),
      });
      setPreview(null);
    } catch {
      setMessage({
        text: "เชื่อมต่อไม่สำเร็จ ไม่มีข้อมูลถูกบันทึก กรุณาลองใหม่",
      });
    } finally {
      setBusy(false);
    }
  }

  const canImport =
    preview !== null &&
    preview.errorCount === 0 &&
    preview.headerErrors.length === 0 &&
    preview.total > 0 &&
    !busy;

  return (
    <div className="flex flex-col gap-6">
      <section className="flex max-w-xl flex-col gap-4 rounded-xl border border-border bg-card p-4 md:p-5">
        <FormField label="เจ้าของสินค้า" htmlFor="si-customer" required>
          <NativeSelect
            id="si-customer"
            value={customerId}
            onChange={(event) => {
              setCustomerId(event.target.value);
              setPreview(null);
            }}
          >
            <option value="">เลือกเจ้าของสินค้า</option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.code} · {customer.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="คลัง" htmlFor="si-warehouse" required>
          <NativeSelect
            id="si-warehouse"
            value={warehouseId}
            onChange={(event) => {
              setWarehouseId(event.target.value);
              setPreview(null);
            }}
          >
            <option value="">เลือกคลัง</option>
            {warehouses.map((warehouse) => (
              <option key={warehouse.id} value={warehouse.id}>
                {warehouse.code} · {warehouse.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField
          label="เลขที่ Invoice เจ้าของสินค้า"
          htmlFor="si-invoice"
          hint="ไม่บังคับ"
        >
          <Input
            id="si-invoice"
            value={invoice}
            onChange={(event) => setInvoice(event.target.value)}
            autoComplete="off"
          />
        </FormField>
        <FormField
          label="กิจกรรม/แคมเปญ"
          htmlFor="si-activity"
          hint="ไม่บังคับ"
        >
          <Input
            id="si-activity"
            value={activity}
            onChange={(event) => setActivity(event.target.value)}
            autoComplete="off"
          />
        </FormField>
        <FormField label="วันที่รับ" htmlFor="si-date" hint="ไม่ใส่ = วันนี้">
          <Input
            id="si-date"
            type="date"
            max={today}
            value={receivedDate}
            onChange={(event) => setReceivedDate(event.target.value)}
          />
        </FormField>
        <a
          href="/api/stock/template?kind=import"
          className="inline-flex min-h-11 w-fit items-center gap-2 text-base font-medium text-info hover:underline"
        >
          <DownloadIcon className="size-5" aria-hidden="true" />
          ดาวน์โหลดไฟล์ตัวอย่าง (.xlsx)
        </a>
        <FormField
          label="ไฟล์ Excel หรือ CSV"
          htmlFor="si-file"
          required
          hint="รหัสสินค้า จำนวน หน่วย ล็อต BBD ตำแหน่ง · ไม่เกิน 5,000 แถว · ถ้ามีแถวผิดแม้แถวเดียวจะไม่นำเข้าเลย"
        >
          <Input
            id="si-file"
            type="file"
            accept=".xlsx,.csv"
            className="pt-2"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setIdempotencyKey(crypto.randomUUID());
              setPreview(null);
              setResult(null);
            }}
          />
        </FormField>
        <div>
          <Button
            type="button"
            variant="secondary"
            onClick={check}
            disabled={busy}
          >
            <FileCheck2Icon aria-hidden="true" />
            {busy && !preview ? "กำลังตรวจ…" : "ตรวจไฟล์"}
          </Button>
        </div>
      </section>

      {message ? (
        <FormMessage>
          {message.text}
          {message.detail ? ` (${message.detail})` : ""}
        </FormMessage>
      ) : null}

      {result ? (
        <div
          role="status"
          data-testid="import-result"
          className="flex max-w-xl flex-col gap-2 rounded-xl border border-border bg-success-soft p-4 text-success-soft-foreground"
        >
          <p className="flex items-center gap-2 text-lg font-semibold">
            <CheckCircle2Icon className="size-6" aria-hidden="true" />
            นำเข้าสำเร็จ {result.rows.toLocaleString("th-TH")} แถว (
            {result.qtyEa.toLocaleString("th-TH")} ชิ้น)
          </p>
          <Link
            href={`/receiving/${result.receiptId}`}
            className="text-base font-medium underline"
          >
            เปิดใบรับ {result.receiptNo}
          </Link>
        </div>
      ) : null}

      {preview ? (
        <section className="flex flex-col gap-3" data-testid="import-preview">
          <h2 className="text-[22px] font-semibold">ผลการตรวจไฟล์</h2>
          {preview.headerErrors.map((error) => (
            <FormMessage key={error}>{error}</FormMessage>
          ))}
          <p className="text-base">
            ทั้งหมด {preview.total.toLocaleString("th-TH")} แถว · ถูกต้อง{" "}
            {preview.valid.toLocaleString("th-TH")} · ผิด{" "}
            <strong className={cn(preview.errorCount > 0 && "text-danger")}>
              {preview.errorCount.toLocaleString("th-TH")}
            </strong>
          </p>
          <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full min-w-[40rem] text-left text-[14px]">
              <caption className="sr-only">ผลตรวจรายแถว</caption>
              <thead>
                <tr className="bg-muted text-[13px] font-semibold">
                  <th scope="col" className="px-3 py-2.5">
                    แถวที่
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    รหัสสินค้า
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    จำนวน
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    ล็อต / BBD
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    ต้นทุนต่อหน่วย
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    ตำแหน่ง
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    ผล
                  </th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr
                    key={row.row}
                    className={cn(
                      "border-t border-border align-top",
                      row.errors.length > 0 && "bg-danger-soft",
                    )}
                    data-row-status={row.errors.length > 0 ? "error" : "ok"}
                  >
                    <td className="px-3 py-2.5 font-mono">{row.row}</td>
                    <td className="px-3 py-2.5 font-mono">{row.sku || "-"}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {row.qty === null
                        ? "-"
                        : `${row.qty.toLocaleString("th-TH")}${row.uom ? ` ${row.uom}` : ""}`}
                    </td>
                    <td className="px-3 py-2.5 font-mono">
                      {[row.lotNo, row.expiryDate]
                        .filter(Boolean)
                        .join(" · ") || "-"}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {row.unitCost
                        ? `${row.unitCost}${row.costUom ? ` /${row.costUom}` : ""}`
                        : "-"}
                    </td>
                    <td className="px-3 py-2.5 font-mono">
                      {row.locationCode ?? "RECEIVING"}
                    </td>
                    <td className="px-3 py-2.5">
                      {row.errors.length > 0 ? (
                        <ul className="list-disc pl-4 font-medium text-danger-soft-foreground">
                          {row.errors.map((error) => (
                            <li key={error}>{error}</li>
                          ))}
                        </ul>
                      ) : (
                        "ถูกต้อง"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <Button
              type="button"
              onClick={runImport}
              disabled={!canImport || !online}
              data-testid="import-commit"
            >
              <UploadIcon aria-hidden="true" />
              {busy
                ? "กำลังนำเข้า…"
                : `นำเข้า ${preview.valid.toLocaleString("th-TH")} แถว`}
            </Button>
            {preview.errorCount > 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">
                แก้ไฟล์ให้ถูกทุกแถวแล้วกดปุ่ม ตรวจไฟล์ ใหม่ จึงจะนำเข้าได้
              </p>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
