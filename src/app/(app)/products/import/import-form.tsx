"use client";

import {
  CheckCircle2Icon,
  DownloadIcon,
  FileCheck2Icon,
  UploadIcon,
} from "lucide-react";
import { useState } from "react";

import {
  commitImportAction,
  previewImportAction,
  type ImportPreview,
} from "@/actions/products";
import { FormField, FormMessage } from "@/components/form-controls";
import { LinkButton } from "@/components/link-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useHydrated } from "@/components/use-hydrated";

export function ImportForm() {
  const hydrated = useHydrated();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send<T>(action: (form: FormData) => Promise<T>) {
    const form = new FormData();
    if (file) form.set("file", file);
    setBusy(true);
    setError(null);
    try {
      return await action(form);
    } catch {
      setError("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function check() {
    if (!file) {
      setError("กรุณาเลือกไฟล์");
      return;
    }
    const result = await send(previewImportAction);
    if (!result) return;
    if (result.ok) setPreview(result.preview);
    else setError(result.error);
  }

  async function commit() {
    const result = await send(commitImportAction);
    if (!result) return;
    if (result.ok) {
      setDone(result.products);
      setPreview(null);
      setFile(null);
    } else {
      setPreview(null);
      setError(result.error);
    }
  }

  if (done !== null) {
    return (
      <div
        role="status"
        className="flex max-w-xl flex-col items-start gap-4 rounded-xl bg-success-soft p-5 text-success-soft-foreground"
      >
        <p className="flex items-center gap-2 text-lg font-bold">
          <CheckCircle2Icon className="size-6" aria-hidden="true" />
          เพิ่มแล้ว {done.toLocaleString("th-TH")} สินค้า
        </p>
        <LinkButton href="/products">ดูสินค้าและสต็อก</LinkButton>
      </div>
    );
  }

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <ol className="flex flex-col gap-5 rounded-xl border border-border bg-card p-5">
        <li className="flex flex-col items-start gap-2">
          <h2 className="text-lg font-bold">1. โหลดไฟล์ตัวอย่างแล้วกรอก</h2>
          <p className="text-muted-foreground">
            หนึ่งแถวต่อหนึ่งสินค้า ถ้าไม่มีรหัสให้เว้นว่าง ระบบจะตั้งให้
            สินค้าที่มีหลายวันหมดอายุให้ใส่หลายแถวโดยใช้รหัสเดียวกัน
          </p>
          <a
            href="/api/import-template"
            className="inline-flex min-h-11 items-center gap-2 font-semibold text-info hover:underline"
          >
            <DownloadIcon className="size-5" aria-hidden="true" />
            โหลดไฟล์ตัวอย่าง (.xlsx)
          </a>
        </li>
        <li className="flex flex-col items-start gap-3">
          <h2 className="text-lg font-bold">2. เลือกไฟล์แล้วกดตรวจ</h2>
          <FormField
            label="ไฟล์ Excel หรือ CSV"
            htmlFor="file"
            className="w-full"
          >
            <Input
              id="file"
              type="file"
              accept=".xlsx,.csv"
              className="pt-2"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setPreview(null);
                setError(null);
              }}
            />
          </FormField>
          <Button
            type="button"
            variant="secondary"
            onClick={check}
            disabled={busy || !hydrated}
          >
            <FileCheck2Icon aria-hidden="true" />
            {busy && !preview ? "กำลังตรวจ…" : "ตรวจไฟล์"}
          </Button>
        </li>
      </ol>

      {error ? <FormMessage>{error}</FormMessage> : null}

      {preview ? (
        preview.errors.length > 0 ? (
          <section
            className="rounded-xl border border-danger bg-card p-5"
            data-testid="import-errors"
          >
            <h2 className="mb-2 text-lg font-bold text-danger">
              พบข้อผิดพลาด {preview.errors.length.toLocaleString("th-TH")} จุด
            </h2>
            <p className="mb-3">
              แก้ในไฟล์ให้ครบแล้วเลือกไฟล์ใหม่ ยังไม่มีอะไรถูกบันทึก
            </p>
            <ul className="flex max-h-96 flex-col gap-1 overflow-y-auto">
              {preview.errors.map((item, index) => (
                <li key={index}>
                  <strong>แถว {item.row}:</strong> {item.message}
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <section
            className="flex flex-col items-start gap-3 rounded-xl border border-border bg-card p-5"
            data-testid="import-ok"
          >
            <h2 className="text-lg font-bold">3. ไฟล์ถูกต้อง พร้อมบันทึก</h2>
            <p>
              จะเพิ่ม{" "}
              <strong>{preview.products.toLocaleString("th-TH")}</strong> สินค้า
              ยอดเริ่มต้นรวม{" "}
              <strong>{preview.pieces.toLocaleString("th-TH")}</strong> ชิ้น
            </p>
            <Button type="button" size="lg" onClick={commit} disabled={busy}>
              <UploadIcon aria-hidden="true" />
              {busy ? "กำลังบันทึก…" : "บันทึกทั้งหมด"}
            </Button>
          </section>
        )
      ) : null}
    </div>
  );
}
