"use client";

import {
  DownloadIcon,
  PlusIcon,
  SaveIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { FormMessage } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { useOnline } from "@/lib/realtime/online";
import { Input } from "@/components/ui/input";
import { saveExpectedAction } from "@/features/stock/actions";
import { useRequestKey } from "@/features/stock/hooks";

export type EditorLine = {
  sku: string;
  qty: string;
  uom: string;
  lotNo: string;
  expiryDate: string;
  // THB per costUom (EA when empty); empty = no cost on this invoice line.
  unitCost: string;
  costUom: string;
};

type PreviewRow = {
  row: number;
  sku: string;
  qty: number | null;
  errors: string[];
};

type Preview = {
  total: number;
  valid: number;
  errorCount: number;
  headerErrors: string[];
  rows: PreviewRow[];
  lines: {
    sku: string;
    qty: number;
    uom: string | null;
    lotNo: string | null;
    expiryDate: string | null;
    unitCost: string | null;
    costUom: string | null;
  }[];
};

const EMPTY_LINE: EditorLine = {
  sku: "",
  qty: "",
  uom: "",
  lotNo: "",
  expiryDate: "",
  unitCost: "",
  costUom: "",
};

// The expected list of a receipt (the lines of the brand owner's invoice, FR-41). Staff type the
// lines or upload a file from the template: the file is checked on the server, bad rows are
// listed with their row numbers, and good lines land in the table to review before saving.
export function ExpectedListEditor({
  receiptId,
  customerId,
  initial,
}: {
  receiptId: string;
  customerId: string;
  initial: EditorLine[];
}) {
  const router = useRouter();
  const online = useOnline();
  const [lines, setLines] = useState<EditorLine[]>(
    initial.length > 0 ? initial : [{ ...EMPTY_LINE }],
  );
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [message, setMessage] = useState<{
    text: string;
    detail?: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const { keyFor, done } = useRequestKey();

  function update(index: number, patch: Partial<EditorLine>) {
    setLines((current) =>
      current.map((line, i) => (i === index ? { ...line, ...patch } : line)),
    );
  }

  async function checkFile() {
    if (!file) return;
    setBusy(true);
    setMessage(null);
    setPreview(null);
    try {
      const form = new FormData();
      form.set("kind", "expected");
      form.set("customerId", customerId);
      form.set("file", file);
      const response = await fetch("/api/stock/lines/preview", {
        method: "POST",
        body: form,
      });
      const json = (await response.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (!response.ok || json.ok !== true) {
        setMessage({
          text: String(json.error ?? "ตรวจไฟล์ไม่สำเร็จ กรุณาลองใหม่"),
        });
        return;
      }
      const result = json as unknown as Preview;
      setPreview(result);
      if (
        result.errorCount === 0 &&
        result.headerErrors.length === 0 &&
        result.lines.length > 0
      ) {
        setLines(
          result.lines.map((line) => ({
            sku: line.sku,
            qty: String(line.qty),
            uom: line.uom ?? "",
            lotNo: line.lotNo ?? "",
            expiryDate: line.expiryDate ?? "",
            unitCost: line.unitCost ?? "",
            costUom: line.costUom ?? "",
          })),
        );
        toast.success("นำรายการจากไฟล์มาใส่ในตารางแล้ว ตรวจแล้วกดบันทึก");
      }
    } catch {
      setMessage({ text: "เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่" });
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setMessage(null);
    const filled = lines.filter(
      (line) => line.sku.trim() !== "" || line.qty.trim() !== "",
    );
    const payload = filled.map((line) => ({
      sku: line.sku.trim(),
      qty: Number(line.qty),
      uom: line.uom.trim() || null,
      lotNo: line.lotNo.trim() || null,
      expiryDate: line.expiryDate || null,
      unitCost: line.unitCost.trim() || null,
      costUom: line.unitCost.trim() ? line.costUom.trim() || null : null,
    }));
    if (payload.some((line) => !line.sku || !Number.isInteger(line.qty))) {
      setBusy(false);
      setMessage({ text: "ทุกแถวต้องมีรหัสสินค้าและจำนวนเป็นจำนวนเต็ม" });
      return;
    }
    const result = await saveExpectedAction({
      receiptId,
      lines: payload,
      idempotencyKey: keyFor(JSON.stringify(payload)),
    });
    setBusy(false);
    if (!result.ok) {
      setMessage({ text: result.error.message, detail: result.error.detail });
      return;
    }
    done();
    toast.success(
      `บันทึกรายการตาม Invoice ${result.data.lines.toLocaleString("th-TH")} รายการ`,
    );
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      {message ? (
        <FormMessage>
          {message.text}
          {message.detail ? ` (${message.detail})` : ""}
        </FormMessage>
      ) : null}

      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[40rem] text-left text-[14px]">
          <caption className="sr-only">รายการที่ต้องได้รับตาม Invoice</caption>
          <thead>
            <tr className="text-[13px] font-semibold">
              <th className="px-1 py-2">รหัสสินค้า</th>
              <th className="px-1 py-2">จำนวน</th>
              <th className="px-1 py-2">หน่วย</th>
              <th className="px-1 py-2">เลขล็อต</th>
              <th className="px-1 py-2">BBD</th>
              <th className="px-1 py-2">ต้นทุน/หน่วย (บาท)</th>
              <th className="px-1 py-2">ต้นทุนต่อ</th>
              <th className="px-1 py-2">
                <span className="sr-only">ลบ</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => (
              <tr key={index}>
                <td className="px-1 py-1">
                  <Input
                    aria-label={`รหัสสินค้า แถว ${index + 1}`}
                    value={line.sku}
                    onChange={(e) => update(index, { sku: e.target.value })}
                    className="font-mono"
                    autoComplete="off"
                  />
                </td>
                <td className="px-1 py-1">
                  <Input
                    aria-label={`จำนวน แถว ${index + 1}`}
                    inputMode="numeric"
                    value={line.qty}
                    onChange={(e) =>
                      update(index, {
                        qty: e.target.value.replace(/[^0-9]/g, ""),
                      })
                    }
                    className="w-28 text-right tabular-nums"
                    autoComplete="off"
                  />
                </td>
                <td className="px-1 py-1">
                  <Input
                    aria-label={`หน่วยนับ แถว ${index + 1}`}
                    value={line.uom}
                    placeholder="EA"
                    onChange={(e) =>
                      update(index, { uom: e.target.value.toUpperCase() })
                    }
                    className="w-24"
                    autoComplete="off"
                  />
                </td>
                <td className="px-1 py-1">
                  <Input
                    aria-label={`เลขล็อต แถว ${index + 1}`}
                    value={line.lotNo}
                    onChange={(e) => update(index, { lotNo: e.target.value })}
                    className="w-40 font-mono"
                    autoComplete="off"
                  />
                </td>
                <td className="px-1 py-1">
                  <Input
                    aria-label={`BBD แถว ${index + 1}`}
                    type="date"
                    value={line.expiryDate}
                    onChange={(e) =>
                      update(index, { expiryDate: e.target.value })
                    }
                    className="w-44"
                  />
                </td>
                <td className="px-1 py-1">
                  <Input
                    aria-label={`ต้นทุนต่อหน่วย แถว ${index + 1}`}
                    inputMode="decimal"
                    value={line.unitCost}
                    onChange={(e) =>
                      update(index, {
                        unitCost: e.target.value
                          .replace(/[^0-9.]/g, "")
                          .slice(0, 16),
                      })
                    }
                    className="w-28 text-right tabular-nums"
                    autoComplete="off"
                  />
                </td>
                <td className="px-1 py-1">
                  <Input
                    aria-label={`หน่วยของต้นทุน แถว ${index + 1}`}
                    value={line.costUom}
                    placeholder="EA"
                    onChange={(e) =>
                      update(index, { costUom: e.target.value.toUpperCase() })
                    }
                    className="w-20"
                    autoComplete="off"
                  />
                </td>
                <td className="px-1 py-1">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() =>
                      setLines((current) =>
                        current.filter((_, i) => i !== index),
                      )
                    }
                    aria-label={`ลบแถว ${index + 1}`}
                  >
                    <Trash2Icon aria-hidden="true" />
                    ลบ
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={() => setLines((current) => [...current, { ...EMPTY_LINE }])}
        >
          <PlusIcon aria-hidden="true" />
          เพิ่มแถว
        </Button>
        <Button type="button" onClick={save} disabled={busy || !online}>
          <SaveIcon aria-hidden="true" />
          {busy ? "กำลังบันทึก…" : "บันทึกรายการตาม Invoice"}
        </Button>
      </div>

      <div className="flex flex-col gap-3 rounded-md border border-border bg-muted p-3">
        <p className="text-base font-semibold">หรือนำเข้าจากไฟล์ Excel / CSV</p>
        <div className="flex flex-wrap items-center gap-3">
          <a
            href="/api/stock/template?kind=expected"
            className="inline-flex min-h-11 items-center gap-2 text-base font-medium text-info hover:underline"
          >
            <DownloadIcon className="size-5" aria-hidden="true" />
            ดาวน์โหลดไฟล์ตัวอย่าง
          </a>
          <Input
            type="file"
            aria-label="ไฟล์รายการตาม Invoice"
            accept=".xlsx,.csv"
            className="max-w-sm pt-2"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setPreview(null);
            }}
          />
          <Button
            type="button"
            variant="secondary"
            onClick={checkFile}
            disabled={!file || busy}
          >
            <UploadIcon aria-hidden="true" />
            ตรวจไฟล์
          </Button>
        </div>
        {preview ? (
          <div className="flex flex-col gap-2" data-testid="expected-preview">
            {preview.headerErrors.map((error) => (
              <FormMessage key={error}>{error}</FormMessage>
            ))}
            <p className="text-base">
              ทั้งหมด {preview.total.toLocaleString("th-TH")} แถว · ถูกต้อง{" "}
              {preview.valid.toLocaleString("th-TH")} · ผิด{" "}
              {preview.errorCount.toLocaleString("th-TH")}
            </p>
            {preview.errorCount > 0 ? (
              <ul className="flex flex-col gap-1 text-base">
                {preview.rows
                  .filter((row) => row.errors.length > 0)
                  .map((row) => (
                    <li
                      key={row.row}
                      className="rounded-md bg-danger-soft px-3 py-2 text-danger-soft-foreground"
                    >
                      แถว {row.row}
                      {row.sku ? ` (${row.sku})` : ""}: {row.errors.join(" · ")}
                    </li>
                  ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
