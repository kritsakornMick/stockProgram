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
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CustomerOption } from "@/features/customers/queries";
import { cn } from "@/lib/utils";

type PreviewRow = {
  row: number;
  sku: string;
  name: string;
  action: "insert" | "update" | null;
  errors: string[];
};

type Preview = {
  total: number;
  valid: number;
  errorCount: number;
  inserts: number;
  updates: number;
  headerErrors: string[];
  rows: PreviewRow[];
};

type Result = { inserted: number; updated: number };

const ACTION_LABELS = { insert: "เพิ่มใหม่", update: "อัปเดต" } as const;

// Step 1: choose customer and file, press "ตรวจไฟล์". Step 2: fix every error in the file and
// check again. Step 3: "นำเข้า" (disabled while any row has an error). The same file is sent for
// the check and for the import, with one idempotency key per chosen file, so a double click or a
// retry never imports twice.
export function ImportWizard({ customers }: { customers: CustomerOption[] }) {
  const [customerId, setCustomerId] = useState("");
  const [updateExisting, setUpdateExisting] = useState(false);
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
    form.set("customerId", customerId);
    form.set("updateExisting", String(updateExisting));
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
    if (!customerId || !file) {
      setMessage({ text: "กรุณาเลือกเจ้าของสินค้าและไฟล์ก่อน" });
      return;
    }
    setBusy(true);
    setMessage(null);
    setResult(null);
    try {
      const { response, json } = await post("/api/products/import/preview");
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
      const { response, json } = await post("/api/products/import/commit");
      if (!response.ok || json.ok !== true) {
        setMessage({
          text: String(json.error ?? "นำเข้าไม่สำเร็จ ไม่มีข้อมูลถูกบันทึก"),
          detail: typeof json.detail === "string" ? json.detail : undefined,
        });
        return;
      }
      setResult({
        inserted: Number(json.inserted),
        updated: Number(json.updated),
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
        <FormField label="เจ้าของสินค้า" htmlFor="import-customer" required>
          <NativeSelect
            id="import-customer"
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

        <FormField
          label="ไฟล์ (.xlsx หรือ .csv ไม่เกิน 5 MB และ 5,000 แถว)"
          htmlFor="import-file"
          required
        >
          <Input
            id="import-file"
            type="file"
            accept=".xlsx,.csv"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              // A new file is a new import: new idempotency key, old check is stale.
              setIdempotencyKey(crypto.randomUUID());
              setPreview(null);
              setResult(null);
            }}
            className="h-auto py-2"
          />
        </FormField>

        <label className="flex items-center gap-3 text-base">
          <input
            type="checkbox"
            checked={updateExisting}
            onChange={(event) => {
              setUpdateExisting(event.target.checked);
              setPreview(null);
            }}
            className="size-6 accent-foreground"
          />
          อัปเดตสินค้าเดิม (ถ้ามีรหัสสินค้านี้อยู่แล้ว)
        </label>

        <div className="flex flex-wrap gap-2">
          <Button
            onClick={check}
            disabled={busy || !customerId || !file}
            variant="secondary"
          >
            <FileCheck2Icon aria-hidden="true" />
            {busy && !preview ? "กำลังตรวจไฟล์…" : "ตรวจไฟล์"}
          </Button>
          <a
            href="/api/products/template"
            className={cn(buttonVariants({ variant: "ghost" }))}
          >
            <DownloadIcon aria-hidden="true" />
            ดาวน์โหลดไฟล์ตัวอย่าง
          </a>
        </div>
      </section>

      {message ? (
        <div className="max-w-3xl">
          <FormMessage>
            {message.text}
            {message.detail ? ` (${message.detail})` : ""}
          </FormMessage>
        </div>
      ) : null}

      {result ? (
        <div className="flex max-w-3xl flex-col gap-3">
          <FormMessage tone="success">
            <span
              className="inline-flex items-center gap-2"
              data-testid="import-result"
            >
              <CheckCircle2Icon className="size-5" aria-hidden="true" />
              นำเข้าสำเร็จ: เพิ่มใหม่ {result.inserted.toLocaleString(
                "th-TH",
              )}{" "}
              รายการ อัปเดต {result.updated.toLocaleString("th-TH")} รายการ
            </span>
          </FormMessage>
          <div>
            <Link
              href="/products"
              className={buttonVariants({ variant: "secondary" })}
            >
              ไปที่รายการสินค้า
            </Link>
          </div>
        </div>
      ) : null}

      {preview ? (
        <section className="flex flex-col gap-3" aria-label="ผลการตรวจไฟล์">
          {preview.headerErrors.map((error) => (
            <FormMessage key={error}>{error}</FormMessage>
          ))}
          <p className="text-base font-semibold" data-testid="import-summary">
            ทั้งหมด {preview.total.toLocaleString("th-TH")} แถว · ถูกต้อง{" "}
            {preview.valid.toLocaleString("th-TH")} (เพิ่มใหม่{" "}
            {preview.inserts.toLocaleString("th-TH")}, อัปเดต{" "}
            {preview.updates.toLocaleString("th-TH")}) · ผิดพลาด{" "}
            {preview.errorCount.toLocaleString("th-TH")}
          </p>
          {preview.errorCount > 0 ? (
            <FormMessage>
              แก้ไขแถวที่ผิดในไฟล์ แล้วเลือกไฟล์ใหม่และตรวจอีกครั้ง
              จึงจะนำเข้าได้
            </FormMessage>
          ) : null}
          <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-left text-[14px]">
              <caption className="sr-only">ตัวอย่างแถวและแถวที่ผิดพลาด</caption>
              <thead>
                <tr>
                  {["แถว", "รหัสสินค้า", "ชื่อสินค้า", "การทำงาน", "ปัญหา"].map(
                    (title) => (
                      <th
                        key={title}
                        scope="col"
                        className="bg-muted px-3 py-2.5 text-[13px] font-semibold"
                      >
                        {title}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr
                    key={row.row}
                    data-testid={
                      row.errors.length > 0
                        ? "import-error-row"
                        : "import-ok-row"
                    }
                    className={cn(
                      "border-t border-border align-top",
                      row.errors.length > 0 && "bg-danger-soft",
                    )}
                  >
                    <td className="px-3 py-2 tabular-nums">{row.row}</td>
                    <td className="px-3 py-2 font-mono">{row.sku || "-"}</td>
                    <td className="px-3 py-2">{row.name || "-"}</td>
                    <td className="px-3 py-2">
                      {row.action ? ACTION_LABELS[row.action] : "-"}
                    </td>
                    <td className="px-3 py-2 text-danger-soft-foreground">
                      {row.errors.join(" · ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <Button onClick={runImport} disabled={!canImport}>
              <UploadIcon aria-hidden="true" />
              {busy ? "กำลังนำเข้า…" : "นำเข้า"}
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
