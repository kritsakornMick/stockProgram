"use client";

import { ClipboardCheckIcon, MinusIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { ScanInput, useScanCompletion } from "@/components/scan-input";
import { ResultBand, ScanLayout } from "@/components/scan-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  countProgressAction,
  listCountLinesAction,
  submitCountLineAction,
} from "@/features/counts/actions";
import type { CountedLine, CountProgress } from "@/features/counts/types";
import {
  listLotsAction,
  lookupLocationAction,
  lookupProductAction,
} from "@/features/stock/actions";
import { useRequestKey } from "@/features/stock/hooks";
import { formatBbd } from "@/lib/dates";
import type { ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";
import { useOnline } from "@/lib/realtime/online";
import { parseScan } from "@/lib/qr";
import { cn } from "@/lib/utils";

type Band = {
  tone: "success" | "danger" | "warning";
  text: string;
  detail?: string;
};

type Place = { id: string; code: string };

// The product being counted. A recount starts from an existing line, so it carries the lot too.
type Selection = {
  productId: string;
  sku: string;
  name: string;
  unit: string;
  trackLots: boolean;
  lotId: string | null;
};

type Lot = { id: string; lotNo: string; expiryDate: string | null };

function describeError(error: ActionError): Band {
  return { tone: "danger", text: error.message, detail: error.detail };
}

// The count scan screen (Phase 5, mobile first). The counter scans a location, then a product
// (and picks the lot when the product has lots), types what is really there and saves. The screen
// never shows the system quantity of a blind count: it does not even receive it. Saving the same
// product at the same place again is a recount, which the database keeps as history.
export function CountScan({
  count,
}: {
  count: {
    id: string;
    countNo: string;
    warehouseId: string;
    blind: boolean;
    open: boolean;
  };
}) {
  const online = useOnline();
  const [location, setLocation] = useState<Place | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [choices, setChoices] = useState<Selection[]>([]);
  const [lots, setLots] = useState<Lot[]>([]);
  const [qty, setQty] = useState("");
  const [lines, setLines] = useState<CountedLine[]>([]);
  const [progress, setProgress] = useState<CountProgress | null>(null);
  const [band, setBand] = useState<Band | null>(null);
  const [busy, setBusy] = useState(false);
  const { resetKey, scanCompleted } = useScanCompletion();
  const { keyFor, done } = useRequestKey();
  const fadeTimer = useRef<number | undefined>(undefined);
  const qtyRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => window.clearTimeout(fadeTimer.current), []);

  const show = useCallback(
    (next: Band | null) => {
      window.clearTimeout(fadeTimer.current);
      setBand(next);
      if (next?.tone === "success" || next?.tone === "danger") scanCompleted();
      if (next?.tone === "success") {
        fadeTimer.current = window.setTimeout(() => setBand(null), 4000);
      }
    },
    [scanCompleted],
  );

  const refresh = useCallback(async () => {
    const [list, progressResult] = await Promise.all([
      listCountLinesAction({ countId: count.id }),
      countProgressAction({ countId: count.id }),
    ]);
    if (list.ok) setLines(list.data);
    if (progressResult.ok) setProgress(progressResult.data);
  }, [count.id]);

  useEffect(() => {
    // Loads the lines already counted when the screen opens (the state is set after the answer).
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch on mount
    void refresh();
  }, [refresh]);

  async function chooseProduct(choice: Selection) {
    setChoices([]);
    setSelection(choice);
    setQty("");
    setLots([]);
    if (choice.trackLots && choice.lotId === null) {
      const result = await listLotsAction({ productId: choice.productId });
      if (result.ok) setLots(result.data);
    }
    feedback("success");
    show({ tone: "success", text: `${choice.sku} · ${choice.name}` });
    window.setTimeout(() => qtyRef.current?.focus(), 50);
  }

  const handleScan = useCallback(
    async (code: string) => {
      if (!count.open) return;
      const parsed = parseScan(code);

      const tryLocation = async (): Promise<boolean> => {
        const result = await lookupLocationAction({
          code,
          warehouseId: count.warehouseId,
        });
        if (!result.ok || !result.data) return false;
        setLocation({ id: result.data.id, code: result.data.code });
        setSelection(null);
        setChoices([]);
        setQty("");
        feedback("success");
        show({ tone: "success", text: `ตำแหน่ง ${result.data.code}` });
        return true;
      };

      const tryProduct = async (): Promise<boolean | "error"> => {
        const result = await lookupProductAction({ code });
        if (!result.ok) {
          feedback("error");
          show(describeError(result.error));
          return "error";
        }
        if (result.data.length === 0) return false;
        const picks = result.data.map((match): Selection => ({
          productId: match.id,
          sku: match.sku,
          name: match.name,
          unit: match.unit,
          trackLots: match.trackLots,
          lotId: null,
        }));
        const serial = result.data.find((match) => match.trackSerial);
        if (serial && result.data.length === 1) {
          feedback("error");
          show({
            tone: "danger",
            text: "สินค้าที่ติดตาม Serial นับจากหน้านี้ไม่ได้",
            detail: `${serial.sku} ให้ตรวจ Serial แยกและใช้ปรับยอด`,
          });
          return "error";
        }
        if (!location) {
          feedback("warning");
          show({
            tone: "warning",
            text: "สแกนตำแหน่งก่อน แล้วสแกนสินค้า",
          });
          return "error";
        }
        const usable = picks.filter(
          (_pick, index) => !result.data[index]?.trackSerial,
        );
        if (usable.length === 1 && usable[0]) {
          await chooseProduct(usable[0]);
        } else {
          setSelection(null);
          setChoices(usable);
          feedback("warning");
          show({
            tone: "warning",
            text: "รหัสนี้ตรงกับสินค้ามากกว่า 1 รายการ เลือกสินค้า",
          });
        }
        return true;
      };

      if (parsed.kind === "location") {
        if (!(await tryLocation())) {
          feedback("error");
          show({ tone: "danger", text: "ไม่พบตำแหน่งนี้ในคลังของใบนับ" });
        }
        return;
      }
      if (parsed.kind === "product" || location) {
        const result = await tryProduct();
        if (result === "error") return;
        if (result) return;
        if (await tryLocation()) return;
      } else {
        if (await tryLocation()) return;
        const result = await tryProduct();
        if (result === "error" || result) return;
      }
      feedback("error");
      show({
        tone: "danger",
        text: "ไม่พบรหัสนี้",
        detail: `รหัสที่สแกน ${code}`,
      });
    },
    // chooseProduct closes over the screen state on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handlers are rebuilt with the selection
    [count, location, show],
  );

  const qtyNumber = /^[0-9]{1,7}$/.test(qty) ? Number(qty) : null;
  const needsLot = selection?.trackLots === true && selection.lotId === null;
  const canSave =
    count.open &&
    online &&
    !busy &&
    !!location &&
    !!selection &&
    qtyNumber !== null &&
    qtyNumber <= 1_000_000 &&
    !needsLot;

  async function save() {
    if (!location || !selection || qtyNumber === null) return;
    setBusy(true);
    const request = {
      countId: count.id,
      productId: selection.productId,
      locationId: location.id,
      lotId: selection.lotId,
      countedQty: qtyNumber,
    };
    const result = await submitCountLineAction({
      ...request,
      idempotencyKey: keyFor(JSON.stringify(request)),
    });
    setBusy(false);
    if (!result.ok) {
      feedback("error");
      show(describeError(result.error));
      return;
    }
    done();
    feedback("success");
    show({
      tone: "success",
      text: `${result.data.recount ? "นับใหม่" : "บันทึก"} ${selection.sku}: ${qtyNumber.toLocaleString("th-TH")} ${selection.unit}`,
      detail:
        result.data.systemQty !== null && result.data.delta !== null
          ? `ในระบบ ${result.data.systemQty.toLocaleString("th-TH")} · ผลต่าง ${result.data.delta > 0 ? "+" : ""}${result.data.delta.toLocaleString("th-TH")}`
          : undefined,
    });
    setSelection(null);
    setLots([]);
    setQty("");
    await refresh();
  }

  const shownLines = location
    ? lines.filter((line) => line.locationId === location.id)
    : lines;

  return (
    <ScanLayout
      context={`นับสต็อก ${count.countNo}`}
      chip={location?.code ?? (count.blind ? "ปิดยอด" : "เห็นยอด")}
      scanInput={
        <ScanInput
          resetKey={resetKey}
          onScan={handleScan}
          disabled={!count.open}
          label="สแกนตำแหน่ง แล้วสแกนสินค้าที่นับ"
        />
      }
      result={
        band ? (
          <div data-testid="result-band">
            <ResultBand tone={band.tone}>
              <div className="flex flex-col">
                <span>{band.text}</span>
                {band.detail ? (
                  <span className="text-base font-medium">{band.detail}</span>
                ) : null}
              </div>
            </ResultBand>
          </div>
        ) : null
      }
      action={
        selection ? (
          <Button
            type="button"
            className="h-16 w-full text-lg"
            disabled={!canSave}
            onClick={() => void save()}
            data-testid="count-save"
          >
            {busy
              ? "กำลังบันทึก…"
              : `บันทึกที่นับได้ ${qtyNumber === null ? "" : qtyNumber.toLocaleString("th-TH")}`}
          </Button>
        ) : (
          <Link
            href={`/counts/${count.id}`}
            data-testid="count-finish"
            className="inline-flex h-16 w-full items-center justify-center gap-2 rounded-full bg-primary text-lg font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            <ClipboardCheckIcon aria-hidden="true" />
            ไปหน้าสรุปและส่งตรวจนับ
          </Link>
        )
      }
    >
      {!count.open ? (
        <p className="rounded-md bg-muted p-3 text-base">
          ใบนับนี้ปิดการนับแล้ว นับเพิ่มไม่ได้
        </p>
      ) : null}

      <div className="flex flex-col gap-1" data-testid="count-progress">
        <p className="text-base font-semibold">
          {progress
            ? `นับแล้ว ${progress.linesCounted.toLocaleString("th-TH")} รายการ · ยังไม่ได้นับ ${progress.linesUncounted.toLocaleString("th-TH")} รายการ`
            : "กำลังโหลดความคืบหน้า…"}
        </p>
        {progress ? (
          <p className="text-sm text-muted-foreground">
            ตำแหน่งที่นับครบแล้ว{" "}
            {progress.locationsDone.toLocaleString("th-TH")} /{" "}
            {progress.locationsTotal.toLocaleString("th-TH")}
          </p>
        ) : null}
      </div>

      {!location ? (
        <p className="text-base text-muted-foreground">
          เริ่มจากสแกนตำแหน่งที่จะนับ
        </p>
      ) : null}

      {choices.length > 0 ? (
        <ul className="flex flex-col gap-2" aria-label="เลือกสินค้า">
          {choices.map((choice) => (
            <li key={choice.productId}>
              <Button
                type="button"
                variant="secondary"
                className="h-14 w-full justify-start"
                onClick={() => void chooseProduct(choice)}
              >
                <span className="font-mono">{choice.sku}</span> {choice.name}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {selection ? (
        <div className="flex flex-col gap-4" data-testid="count-entry">
          <div className="rounded-md border border-border bg-card p-3">
            <p
              className="font-mono text-base font-semibold"
              data-testid="product-sku"
            >
              {selection.sku}
            </p>
            <p className="text-base">{selection.name}</p>
            <p className="text-[14px] text-muted-foreground">
              ตำแหน่ง {location?.code ?? "-"}
              {selection.lotId ? " · นับใหม่ของล็อตเดิม" : ""}
            </p>
          </div>

          {selection.trackLots ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="text-base font-semibold">
                เลือกล็อตที่นับ
              </legend>
              {selection.lotId !== null ? (
                <p className="text-base">
                  ล็อต{" "}
                  <span className="font-mono font-semibold">
                    {lines.find(
                      (line) =>
                        line.productId === selection.productId &&
                        line.lotId === selection.lotId,
                    )?.lotNo ?? ""}
                  </span>
                </p>
              ) : lots.length === 0 ? (
                <p className="text-base text-muted-foreground">
                  ไม่พบล็อตของสินค้านี้ในระบบ
                </p>
              ) : (
                lots.map((lot) => (
                  <label
                    key={lot.id}
                    className="flex min-h-12 cursor-pointer items-center gap-3 rounded-md border border-border bg-card px-3 py-2 text-base"
                  >
                    <input
                      type="radio"
                      name="count-lot"
                      className="size-5 accent-foreground"
                      onChange={() =>
                        setSelection((current) =>
                          current ? { ...current, lotId: lot.id } : current,
                        )
                      }
                      data-testid={`lot-${lot.lotNo}`}
                    />
                    <span className="font-mono font-semibold">{lot.lotNo}</span>
                    {lot.expiryDate
                      ? ` · BBD ${formatBbd(lot.expiryDate)}`
                      : ""}
                  </label>
                ))
              )}
            </fieldset>
          ) : null}

          <div className="flex flex-col gap-2">
            <label htmlFor="count-qty" className="text-base font-semibold">
              จำนวนที่นับได้จริง ({selection.unit})
            </label>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                className="size-16"
                aria-label="ลดจำนวน"
                onClick={() =>
                  setQty(String(Math.max((qtyNumber ?? 0) - 1, 0)))
                }
              >
                <MinusIcon aria-hidden="true" />
              </Button>
              <Input
                id="count-qty"
                ref={qtyRef}
                inputMode="numeric"
                inputSize="lg"
                data-testid="count-qty"
                className="flex-1 text-center text-[56px] leading-none font-bold tabular-nums"
                value={qty}
                placeholder="0"
                onChange={(event) =>
                  setQty(event.target.value.replace(/[^0-9]/g, "").slice(0, 7))
                }
                autoComplete="off"
              />
              <Button
                type="button"
                variant="secondary"
                className="size-16"
                aria-label="เพิ่มจำนวน"
                onClick={() => setQty(String((qtyNumber ?? 0) + 1))}
              >
                <PlusIcon aria-hidden="true" />
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">
              ถ้าไม่มีของอยู่เลยให้ใส่ 0
            </p>
          </div>
        </div>
      ) : null}

      <section className="flex flex-col gap-2" aria-label="รายการที่นับแล้ว">
        <h2 className="text-lg font-semibold">
          {location ? `นับแล้วที่ตำแหน่ง ${location.code}` : "รายการที่นับแล้ว"}
        </h2>
        {shownLines.length === 0 ? (
          <p className="text-base text-muted-foreground">ยังไม่มีรายการ</p>
        ) : (
          <ul className="flex flex-col gap-2" data-testid="counted-lines">
            {shownLines.map((line) => (
              <li
                key={line.id}
                data-testid="counted-line"
                data-sku={line.sku}
                className={cn(
                  "flex items-center justify-between gap-3 rounded-md border border-border bg-card p-3",
                )}
              >
                <div className="min-w-0">
                  <p className="font-mono text-base font-semibold">
                    {line.sku}
                    {line.lotNo ? (
                      <span className="font-normal"> · ล็อต {line.lotNo}</span>
                    ) : null}
                  </p>
                  <p className="truncate text-[14px] text-muted-foreground">
                    {line.productName}
                    {location ? "" : ` · ${line.locationCode}`}
                    {line.zeroConfirmed ? " · ยืนยันว่าไม่มี" : ""}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span
                    className="text-xl font-bold tabular-nums"
                    data-testid="counted-qty"
                  >
                    {line.countedQty.toLocaleString("th-TH")}
                  </span>
                  {count.open ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      data-testid="recount"
                      onClick={() => {
                        setLocation({
                          id: line.locationId,
                          code: line.locationCode,
                        });
                        void chooseProduct({
                          productId: line.productId,
                          sku: line.sku,
                          name: line.productName,
                          unit: line.unit,
                          trackLots: line.lotId !== null,
                          lotId: line.lotId,
                        });
                      }}
                    >
                      นับใหม่
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </ScanLayout>
  );
}
