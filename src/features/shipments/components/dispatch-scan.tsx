"use client";

import {
  CheckCircle2Icon,
  Volume2Icon,
  VolumeXIcon,
  XCircleIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { NativeSelect } from "@/components/form-controls";
import { ScanInput, useScanCompletion } from "@/components/scan-input";
import { ScanLayout } from "@/components/scan-layout";
import { Button } from "@/components/ui/button";
import type { CustomerOption } from "@/features/customers/queries";
import {
  bindTrackingAction,
  findShipmentsAction,
  loadUnscannedAction,
} from "@/features/shipments/scan-actions";
import {
  parseIssueNoScan,
  parseTrackingScan,
} from "@/features/shipments/scan-codes";
import type { ScanShipment } from "@/features/shipments/scan-types";
import { SHIPMENT_STATUS_LABELS } from "@/features/shipments/status";
import { CARRIERS, carrierLabel, isCarrierCode } from "@/lib/carriers";
import { formatDateTime } from "@/lib/dates";
import { feedback } from "@/lib/feedback";
import { useStoredValue } from "@/lib/stored-value";
import { cn } from "@/lib/utils";

type Band =
  | { kind: "success"; title: string; detail: string }
  | { kind: "error"; title: string; detail: string };

const CARRIER_KEY = "dispatch-scan:carrier";
const SOUND_KEY = "dispatch-scan:sound";
const PICKABLE = CARRIERS.filter((carrier) => carrier.code !== "OTHER");

function qtyTotal(shipment: ScanShipment): number {
  return shipment.items.reduce((sum, item) => sum + item.qtyEa, 0);
}

// "ยิงส่งมอบขนส่ง": pick the carrier once, then for each parcel scan the shipment slip (step 1) and
// the label's tracking barcode (step 2). The tracking number is saved with set_shipment_tracking
// (the database refuses a number another shipment already has). Big green or red answer, a beep
// (can be muted), and the field is ready for the next parcel.
export function DispatchScan({
  customers,
  initialUnscanned,
  initialTruncated,
  initialTodayCount,
}: {
  customers: CustomerOption[];
  initialUnscanned: ScanShipment[];
  initialTruncated: boolean;
  initialTodayCount: number;
}) {
  const [storedCarrier, setCarrier] = useStoredValue(CARRIER_KEY, "");
  const carrier = isCarrierCode(storedCarrier) ? storedCarrier : "";
  const [sound, setSound] = useStoredValue(SOUND_KEY, "on");
  const soundOn = sound !== "off";

  const [current, setCurrent] = useState<ScanShipment | null>(null);
  const [candidates, setCandidates] = useState<ScanShipment[]>([]);
  const [band, setBand] = useState<Band | null>(null);
  const [busy, setBusy] = useState(false);
  const [todayCount, setTodayCount] = useState(initialTodayCount);
  const [unscanned, setUnscanned] = useState(initialUnscanned);
  const [truncated, setTruncated] = useState(initialTruncated);
  const [customerId, setCustomerId] = useState("");
  const { resetKey, scanCompleted } = useScanCompletion();
  const suggestTimer = useRef<number | null>(null);
  const suggestSeq = useRef(0);

  useEffect(
    () => () => {
      if (suggestTimer.current !== null) {
        window.clearTimeout(suggestTimer.current);
      }
    },
    [],
  );

  const refreshUnscanned = useCallback(async (customer: string) => {
    const result = await loadUnscannedAction({
      customerId: customer === "" ? null : customer,
    });
    if (result.ok) {
      setUnscanned(result.data.shipments);
      setTruncated(result.data.truncated);
    }
  }, []);

  function fail(title: string, detail = "") {
    setBand({ kind: "error", title, detail });
    feedback("error", { sound: soundOn });
  }

  function load(shipment: ScanShipment) {
    setCurrent(shipment);
    setCandidates([]);
    setBand(null);
  }

  async function step1(code: string, issueNo: string | null) {
    const result = await findShipmentsAction({ q: code });
    if (!result.ok) {
      fail(result.error.message);
      return;
    }
    const { shipments } = result.data;
    if (shipments.length === 0) {
      fail(
        issueNo
          ? `ไม่พบรายการ ${issueNo} ในรายการรอส่ง/ส่งแล้ว`
          : "ไม่พบรายการที่ตรงกับที่พิมพ์",
        issueNo
          ? "รายการอาจถึงผู้รับแล้ว ตีกลับ หรือยกเลิก"
          : "ลองพิมพ์ชื่อผู้รับ เบอร์โทร หรือเลขที่ GI- ให้ตรงขึ้น",
      );
      return;
    }
    const [only] = shipments;
    if (shipments.length === 1 && only) {
      load(only);
    } else {
      setCurrent(null);
      setCandidates(shipments);
      setBand(null);
    }
  }

  async function step2(code: string, shipment: ScanShipment) {
    const tracking = parseTrackingScan(code);
    if (!tracking) {
      fail(
        "บาร์โค้ดนี้ไม่ใช่เลขพัสดุ",
        "เลขพัสดุใช้ได้เฉพาะตัวอักษร ตัวเลข และขีดกลาง (3-40 ตัว)",
      );
      return;
    }
    if (!carrier) {
      fail(
        "เลือกขนส่งก่อน",
        "เลือกขนส่งที่ด้านบนของหน้า แล้วสแกนเลขพัสดุอีกครั้ง",
      );
      return;
    }
    const result = await bindTrackingAction({
      issueId: shipment.issueId,
      carrier,
      tracking,
      idempotencyKey: crypto.randomUUID(),
    });
    if (!result.ok) {
      fail(
        result.error.message,
        result.error.code === "TRACKING_ALREADY_USED" && result.error.detail
          ? `เลขนี้อยู่ที่รายการ ${result.error.detail}`
          : (result.error.detail ?? ""),
      );
      return;
    }
    feedback("success", { sound: soundOn });
    setBand({
      kind: "success",
      title: "ผูกแล้ว ✓",
      detail: `${result.data.issueNo} · ${result.data.tracking}`,
    });
    setCurrent(null);
    setCandidates([]);
    setTodayCount(result.data.todayCount);
    await refreshUnscanned(customerId);
  }

  async function handleScan(code: string) {
    if (busy) return;
    setBusy(true);
    try {
      const issueNo = parseIssueNoScan(code);
      if (current === null || issueNo !== null) {
        await step1(code, issueNo);
      } else {
        await step2(code, current);
      }
    } catch {
      fail("เชื่อมต่อไม่สำเร็จ", "ตรวจสัญญาณแล้วสแกนอีกครั้ง");
    } finally {
      setBusy(false);
      scanCompleted();
    }
  }

  // Suggestions while typing a name or phone (not for a scanned code, which arrives with Enter).
  function onTextChange(text: string) {
    if (suggestTimer.current !== null)
      window.clearTimeout(suggestTimer.current);
    const query = text.trim();
    if (current !== null || query.length < 2 || parseIssueNoScan(query)) {
      suggestSeq.current += 1;
      if (query.length < 2) setCandidates([]);
      return;
    }
    suggestTimer.current = window.setTimeout(async () => {
      const seq = ++suggestSeq.current;
      const result = await findShipmentsAction({ q: query });
      if (seq === suggestSeq.current && result.ok) {
        setCandidates(result.data.shipments);
      }
    }, 250);
  }

  async function changeCustomer(value: string) {
    setCustomerId(value);
    await refreshUnscanned(value);
  }

  const step = current ? 2 : 1;
  const label =
    step === 1
      ? "ขั้น 1 · สแกนใบปะหน้า (GI-…) หรือพิมพ์ชื่อ/เบอร์โทรผู้รับ"
      : `ขั้น 2 · สแกนบาร์โค้ดเลขพัสดุของ ${current?.issueNo ?? ""}`;

  return (
    <div className="flex flex-col gap-4" data-testid="dispatch-scan">
      <section className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4">
        <label className="flex min-w-[14rem] flex-1 flex-col gap-1.5 text-base font-semibold">
          ขนส่งที่ส่งวันนี้
          <NativeSelect
            id="scan-carrier"
            value={carrier}
            onChange={(event) => setCarrier(event.target.value)}
            data-testid="scan-carrier"
          >
            <option value="">เลือกขนส่ง</option>
            {PICKABLE.map((item) => (
              <option key={item.code} value={item.code}>
                {item.label}
              </option>
            ))}
          </NativeSelect>
        </label>
        <Button
          type="button"
          variant="secondary"
          className="h-11"
          aria-pressed={soundOn}
          onClick={() => setSound(soundOn ? "off" : "on")}
          data-testid="scan-sound"
        >
          {soundOn ? (
            <Volume2Icon aria-hidden="true" />
          ) : (
            <VolumeXIcon aria-hidden="true" />
          )}
          เสียง: {soundOn ? "เปิด" : "ปิด"}
        </Button>
        <p className="text-lg font-semibold" aria-live="polite">
          วันนี้ยิงแล้ว{" "}
          <span className="font-mono text-2xl" data-testid="scan-today-count">
            {todayCount.toLocaleString("th-TH")}
          </span>{" "}
          กล่อง
        </p>
      </section>

      <ScanLayout
        context={`ยิงส่งมอบขนส่ง · ${carrier ? carrierLabel(carrier) : "ยังไม่เลือกขนส่ง"}`}
        chip={`ขั้น ${step}`}
        scanInput={
          <ScanInput
            label={label}
            placeholder={
              step === 1
                ? "สแกนใบปะหน้า หรือพิมพ์ชื่อ/เบอร์โทร แล้วกด Enter"
                : "สแกนเลขพัสดุ แล้วกด Enter"
            }
            onScan={handleScan}
            onTextChange={onTextChange}
            disabled={busy}
            resetKey={resetKey}
          />
        }
        result={
          band ? (
            <div
              role={band.kind === "error" ? "alert" : "status"}
              data-testid="scan-result"
              data-kind={band.kind}
              className={cn(
                "flex items-center gap-3 rounded-md px-4 py-5",
                band.kind === "success"
                  ? "bg-success text-success-foreground"
                  : "bg-danger text-danger-foreground",
              )}
            >
              {band.kind === "success" ? (
                <CheckCircle2Icon className="size-10 shrink-0" aria-hidden />
              ) : (
                <XCircleIcon className="size-10 shrink-0" aria-hidden />
              )}
              <div className="min-w-0">
                <p className="text-2xl leading-tight font-bold break-words md:text-3xl">
                  {band.title}
                </p>
                {band.detail ? (
                  <p className="mt-1 font-mono text-base break-all md:text-lg">
                    {band.detail}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null
        }
      >
        {current ? (
          <CurrentShipment
            shipment={current}
            onClear={() => {
              setCurrent(null);
              setBand(null);
            }}
          />
        ) : candidates.length > 0 ? (
          <ul
            className="flex flex-col gap-2"
            aria-label="รายการที่ตรงกับที่พิมพ์"
            data-testid="scan-candidates"
          >
            {candidates.map((shipment) => (
              <li key={shipment.issueId}>
                <ShipmentButton shipment={shipment} onPick={load} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">
            เริ่มจากสแกน QR บนใบปะหน้า หรือพิมพ์ชื่อ เบอร์โทร ผู้รับ
            หรือกดเลือกจากรายการ ยังไม่ได้ยิง ด้านล่าง
          </p>
        )}
      </ScanLayout>

      <section
        className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
        data-testid="scan-unscanned"
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-[22px] font-semibold">
            ยังไม่ได้ยิง{" "}
            <span className="font-mono" data-testid="scan-unscanned-count">
              {unscanned.length.toLocaleString("th-TH")}
            </span>{" "}
            รายการ
          </h2>
          <label className="flex min-w-[14rem] flex-col gap-1.5 text-base font-semibold">
            เจ้าของสินค้า
            <NativeSelect
              value={customerId}
              onChange={(event) => void changeCustomer(event.target.value)}
              data-testid="scan-customer"
            >
              <option value="">ทั้งหมด</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.code} · {customer.name}
                </option>
              ))}
            </NativeSelect>
          </label>
        </div>
        {unscanned.length === 0 ? (
          <p className="text-muted-foreground">ไม่มีรายการรอยิง ยิงครบแล้ว</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {unscanned.map((shipment) => (
              <li key={shipment.issueId}>
                <ShipmentButton
                  shipment={shipment}
                  onPick={load}
                  testId="unscanned-row"
                />
              </li>
            ))}
          </ul>
        )}
        {truncated ? (
          <p className="text-sm text-muted-foreground">
            แสดง 200 รายการแรก (เก่าสุดก่อน)
            เลือกเจ้าของสินค้าเพื่อดูส่วนที่เหลือ
          </p>
        ) : null}
      </section>
    </div>
  );
}

function ShipmentButton({
  shipment,
  onPick,
  testId = "scan-candidate",
}: {
  shipment: ScanShipment;
  onPick: (shipment: ScanShipment) => void;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => onPick(shipment)}
      data-testid={testId}
      className="flex min-h-14 w-full flex-col gap-0.5 rounded-md border border-border bg-background px-3 py-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-mono text-base font-semibold">
          {shipment.issueNo}
        </span>
        <span className="text-[13px] text-muted-foreground">
          {shipment.customerCode} · {formatDateTime(shipment.createdAt)}
        </span>
      </span>
      <span className="text-base">
        {shipment.recipientName}
        {shipment.recipientPhone ? ` · ${shipment.recipientPhone}` : ""}
      </span>
      <span className="text-[13px] text-muted-foreground">
        {qtyTotal(shipment).toLocaleString("th-TH")} ชิ้น ·{" "}
        {SHIPMENT_STATUS_LABELS[shipment.status]}
        {shipment.trackingNo ? ` · เลขเดิม ${shipment.trackingNo}` : ""}
      </span>
    </button>
  );
}

// The shipment being dispatched, with everything the person needs to double-check the parcel.
function CurrentShipment({
  shipment,
  onClear,
}: {
  shipment: ScanShipment;
  onClear: () => void;
}) {
  return (
    <section
      className="flex flex-col gap-3 rounded-md border-2 border-primary bg-card p-4"
      data-testid="scan-current"
      data-issue-no={shipment.issueNo}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-mono text-2xl font-bold">{shipment.issueNo}</p>
          <p className="text-[14px] text-muted-foreground">
            {shipment.customerCode} · {shipment.customerName}
            {shipment.activityRef ? ` · ${shipment.activityRef}` : ""}
          </p>
        </div>
        <Button type="button" variant="secondary" onClick={onClear}>
          เลือกรายการอื่น
        </Button>
      </div>
      <div>
        <p className="text-xl font-semibold">{shipment.recipientName}</p>
        {shipment.recipientPhone ? (
          <p className="font-mono text-base">{shipment.recipientPhone}</p>
        ) : null}
        <p className="text-base break-words text-muted-foreground">
          {shipment.recipientAddress}
          {shipment.recipientPostcode ? ` ${shipment.recipientPostcode}` : ""}
        </p>
      </div>
      <ul className="divide-y divide-border" aria-label="สินค้าในกล่อง">
        {shipment.items.map((item) => (
          <li
            key={item.sku}
            className="flex items-baseline justify-between gap-3 py-2"
          >
            <span className="min-w-0">
              <span className="block font-semibold break-words">
                {item.name}
              </span>
              <span className="block font-mono text-[13px] text-muted-foreground">
                {item.sku}
              </span>
            </span>
            <span className="shrink-0 font-mono text-2xl font-bold">
              ×{item.qtyEa.toLocaleString("th-TH")}
            </span>
          </li>
        ))}
      </ul>
      {shipment.status === "shipped" ? (
        <p className="rounded-md bg-warning px-3 py-2 font-semibold text-warning-foreground">
          รายการนี้ส่งแล้ว ({carrierLabel(shipment.carrier)}{" "}
          {shipment.trackingNo}) การสแกนเลขใหม่จะเป็นการแก้เลขพัสดุ
        </p>
      ) : null}
    </section>
  );
}
