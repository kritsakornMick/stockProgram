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
import { Input } from "@/components/ui/input";
import { CARRIERS, carrierLabel, isCarrierCode } from "@/lib/carriers";
import { useOnline } from "@/lib/realtime/online";
import { useStoredValue } from "@/lib/stored-value";
import { cn } from "@/lib/utils";

type PreviewRow = {
  row: number;
  issueNo: string;
  carrier: string | null;
  tracking: string;
  action: "shipped" | "corrected" | "unchanged" | null;
  errors: string[];
};

type Preview = {
  total: number;
  valid: number;
  errorCount: number;
  headerErrors: string[];
  rows: PreviewRow[];
};

const ACTION_LABELS = {
  shipped: "ผูกเลขพัสดุใหม่",
  corrected: "แก้เลขพัสดุ",
  unchanged: "เหมือนเดิม",
} as const;

// "นำเข้าเลขพัสดุ": download the template, upload the file the label program made, see every bad
// row (unknown issue, cancelled or delivered, a number another parcel has, a bad number), fix the
// file and check again, then import. All or nothing. One idempotency key per check.
export function TrackingImportWizard() {
  const online = useOnline();
  const [storedCarrier, setCarrier] = useStoredValue(
    "import-tracking:carrier",
    "",
  );
  const defaultCarrier = isCarrierCode(storedCarrier) ? storedCarrier : "";
  const [file, setFile] = useState<File | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<{
    count: number;
    shipped: number;
    corrected: number;
    unchanged: number;
  } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function body(): FormData {
    const form = new FormData();
    form.set("defaultCarrier", defaultCarrier);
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
    if (!file) {
      setMessage("กรุณาเลือกไฟล์ก่อน");
      return;
    }
    setBusy(true);
    setMessage(null);
    setResult(null);
    setIdempotencyKey(crypto.randomUUID());
    try {
      const { response, json } = await post(
        "/api/shipments/import-tracking/preview",
      );
      if (!response.ok || json.ok !== true) {
        setPreview(null);
        setMessage(String(json.error ?? "ตรวจไฟล์ไม่สำเร็จ กรุณาลองใหม่"));
        return;
      }
      setPreview(json as unknown as Preview);
    } catch {
      setMessage("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่");
    } finally {
      setBusy(false);
    }
  }

  async function runImport() {
    setBusy(true);
    setMessage(null);
    try {
      const { response, json } = await post(
        "/api/shipments/import-tracking/commit",
      );
      if (!response.ok || json.ok !== true) {
        setMessage(
          String(json.error ?? "นำเข้าไม่สำเร็จ ไม่มีข้อมูลถูกบันทึก"),
        );
        if (Array.isArray(json.rows)) {
          const rows = json.rows as PreviewRow[];
          const errorCount = rows.filter((row) => row.errors.length > 0).length;
          setPreview({
            total: rows.length,
            valid: rows.length - errorCount,
            errorCount,
            headerErrors: [],
            rows: [
              ...rows.filter((row) => row.errors.length > 0),
              ...rows.filter((row) => row.errors.length === 0),
            ],
          });
        }
        return;
      }
      setResult({
        count: Number(json.count),
        shipped: Number(json.shipped),
        corrected: Number(json.corrected),
        unchanged: Number(json.unchanged),
      });
      setPreview(null);
    } catch {
      setMessage("เชื่อมต่อไม่สำเร็จ ไม่มีข้อมูลถูกบันทึก กรุณาลองใหม่");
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
        <FormField
          label="ขนส่งเริ่มต้น (ใช้กับแถวที่ไม่ได้ใส่ขนส่งในไฟล์)"
          htmlFor="it-carrier"
        >
          <NativeSelect
            id="it-carrier"
            value={defaultCarrier}
            onChange={(event) => {
              setCarrier(event.target.value);
              setPreview(null);
            }}
          >
            <option value="">ไม่เลือก (ต้องใส่ขนส่งในไฟล์ทุกแถว)</option>
            {CARRIERS.filter((carrier) => carrier.code !== "OTHER").map(
              (carrier) => (
                <option key={carrier.code} value={carrier.code}>
                  {carrier.label}
                </option>
              ),
            )}
          </NativeSelect>
        </FormField>
        <Link
          href="/api/shipments/import-tracking/template"
          prefetch={false}
          download
          className="inline-flex min-h-11 w-fit items-center gap-2 text-base font-medium text-info hover:underline"
        >
          <DownloadIcon className="size-5" aria-hidden="true" />
          ดาวน์โหลดไฟล์ตัวอย่าง (.xlsx)
        </Link>
        <FormField
          label="ไฟล์ Excel หรือ CSV"
          htmlFor="it-file"
          required
          hint="คอลัมน์: เลขที่รายการ (GI-…, จำเป็น) · ขนส่ง (รหัสหรือชื่อ เช่น FLASH, ไม่ใส่ก็ได้ถ้าเลือกขนส่งเริ่มต้น) · เลขพัสดุ (จำเป็น) · ไม่เกิน 2,000 แถว · ถ้ามีแถวผิดแม้แถวเดียวจะไม่นำเข้าเลย"
        >
          <Input
            id="it-file"
            type="file"
            accept=".xlsx,.csv"
            className="pt-2"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setPreview(null);
              setResult(null);
              setMessage(null);
            }}
          />
        </FormField>
        <div>
          <Button
            type="button"
            variant="secondary"
            onClick={check}
            disabled={busy}
            data-testid="tracking-import-check"
          >
            <FileCheck2Icon aria-hidden="true" />
            {busy && !preview ? "กำลังตรวจ…" : "ตรวจไฟล์"}
          </Button>
        </div>
      </section>

      {message ? <FormMessage>{message}</FormMessage> : null}

      {result ? (
        <div
          role="status"
          data-testid="tracking-import-result"
          className="flex max-w-xl flex-col gap-2 rounded-xl border border-border bg-success-soft p-4 text-success-soft-foreground"
        >
          <p className="flex items-center gap-2 text-lg font-semibold">
            <CheckCircle2Icon className="size-6" aria-hidden="true" />
            นำเข้าสำเร็จ {result.count.toLocaleString("th-TH")} แถว
          </p>
          <p>
            ผูกเลขใหม่ {result.shipped.toLocaleString("th-TH")} · แก้เลข{" "}
            {result.corrected.toLocaleString("th-TH")} · เหมือนเดิม{" "}
            {result.unchanged.toLocaleString("th-TH")}
          </p>
          <Link href="/shipments" className="text-base font-medium underline">
            ดูรายการส่งของออก
          </Link>
        </div>
      ) : null}

      {preview ? (
        <section
          className="flex flex-col gap-3"
          data-testid="tracking-import-preview"
        >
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
                    เลขที่รายการ
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    ขนส่ง
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    เลขพัสดุ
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
                    <td className="px-3 py-2.5 font-mono">
                      {row.issueNo || "-"}
                    </td>
                    <td className="px-3 py-2.5">
                      {row.carrier ? carrierLabel(row.carrier) : "-"}
                    </td>
                    <td className="px-3 py-2.5 font-mono">
                      {row.tracking || "-"}
                    </td>
                    <td className="px-3 py-2.5">
                      {row.errors.length > 0 ? (
                        <ul className="list-disc pl-4 font-medium text-danger-soft-foreground">
                          {row.errors.map((error) => (
                            <li key={error}>{error}</li>
                          ))}
                        </ul>
                      ) : (
                        `ถูกต้อง${row.action ? ` · ${ACTION_LABELS[row.action]}` : ""}`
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
              data-testid="tracking-import-commit"
            >
              <UploadIcon aria-hidden="true" />
              {busy
                ? "กำลังนำเข้า…"
                : `นำเข้า ${preview.total.toLocaleString("th-TH")} เลขพัสดุ`}
            </Button>
            {preview.errorCount > 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">
                แก้ไฟล์ให้ถูกทุกแถว แล้วเลือกไฟล์และกดปุ่ม ตรวจไฟล์ ใหม่
                จึงจะนำเข้าได้
              </p>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
