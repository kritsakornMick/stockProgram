"use client";

import { CheckCircle2Icon, PackageIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { ScanInput, useScanCompletion } from "@/components/scan-input";
import { ResultBand, ScanLayout } from "@/components/scan-layout";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { lookupOrderAction, markPackedAction } from "@/features/orders/actions";
import { ShipForm } from "@/features/orders/components/ship-form";
import type { OrderBrief } from "@/features/orders/types";
import { useRequestKey } from "@/features/stock/hooks";
import { isTrackingNo } from "@/lib/carriers";
import type { ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";
import { parseScan } from "@/lib/qr";

type Band = {
  tone: "success" | "danger" | "warning";
  text: string;
  detail?: string;
};

function describe(error: ActionError): Band {
  return { tone: "danger", text: error.message, detail: error.detail };
}

function OrderCard({ order }: { order: OrderBrief }) {
  const total = order.items.reduce((sum, line) => sum + line.qty, 0);
  const picked = order.items.reduce((sum, line) => sum + line.pickedQty, 0);
  return (
    <div
      className="flex flex-col gap-3 rounded-md border border-border bg-card p-3"
      data-testid="station-order"
      data-order-id={order.id}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p
            className="font-mono text-lg font-bold"
            data-testid="station-order-no"
          >
            {order.orderNo}
          </p>
          <p className="text-base">
            <span className="font-mono">{order.customerCode}</span> ·{" "}
            {order.recipientName}
          </p>
        </div>
        <StatusBadge status={`order.${order.status}`} size="scan" />
      </div>
      <ul className="flex flex-col gap-1">
        {order.items.map((line) => (
          <li
            key={line.sku}
            className="flex items-center justify-between gap-3 text-base"
          >
            <span className="min-w-0 truncate">
              <span className="font-mono font-semibold">{line.sku}</span>{" "}
              {line.name}
            </span>
            <span className="font-bold tabular-nums">
              {line.pickedQty.toLocaleString("th-TH")} /{" "}
              {line.qty.toLocaleString("th-TH")}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-[14px] text-muted-foreground">
        หยิบแล้ว {picked.toLocaleString("th-TH")} จาก{" "}
        {total.toLocaleString("th-TH")} ชิ้น
      </p>
    </div>
  );
}

function BandView({ band }: { band: Band | null }) {
  if (!band) return null;
  return (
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
  );
}

function useBand(scanCompleted: () => void) {
  const [band, setBand] = useState<Band | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const show = useCallback(
    (next: Band | null) => {
      window.clearTimeout(timer.current);
      setBand(next);
      // Every result ends the scan, so the same order can be scanned again at once.
      if (next) scanCompleted();
      if (next?.tone === "success") {
        timer.current = window.setTimeout(() => setBand(null), 4000);
      }
    },
    [scanCompleted],
  );
  return { band, show };
}

// The packing station (/pack): scan the order QR from the packing slip, check the items and press
// "แพ็กแล้ว". An order that is not fully picked cannot be packed.
export function PackStation({ initialCode }: { initialCode?: string }) {
  const [order, setOrder] = useState<OrderBrief | null>(null);
  const [packed, setPacked] = useState<{ id: string; orderNo: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const { resetKey, scanCompleted } = useScanCompletion();
  const { band, show } = useBand(scanCompleted);
  const { keyFor, done } = useRequestKey();

  const load = useCallback(
    async (code: string) => {
      const result = await lookupOrderAction({ code });
      if (!result.ok) {
        feedback("error");
        show(describe(result.error));
        return;
      }
      if (!result.data) {
        feedback("error");
        show({ tone: "danger", text: "ไม่พบออเดอร์นี้", detail: code });
        setOrder(null);
        return;
      }
      setOrder(result.data);
      const status = result.data.status;
      if (status === "picking") {
        const complete = result.data.items.every(
          (line) => line.pickedQty === line.qty,
        );
        feedback(complete ? "success" : "warning");
        show(
          complete
            ? {
                tone: "success",
                text: `ออเดอร์ ${result.data.orderNo}`,
                detail: "หยิบครบแล้ว พร้อมแพ็ก",
              }
            : {
                tone: "warning",
                text: "ยังหยิบไม่ครบ แพ็กไม่ได้",
                detail: "กลับไปหยิบสินค้าให้ครบก่อน",
              },
        );
      } else {
        feedback(status === "packed" ? "warning" : "error");
        show({
          tone: status === "packed" ? "warning" : "danger",
          text:
            status === "pending"
              ? "ออเดอร์นี้ยังไม่ได้เริ่มหยิบ"
              : status === "packed"
                ? "ออเดอร์นี้แพ็กไปแล้ว ไปหน้าจัดส่งได้เลย"
                : status === "shipped"
                  ? "ออเดอร์นี้ส่งไปแล้ว"
                  : "ออเดอร์นี้ถูกยกเลิก",
        });
      }
    },
    [show],
  );

  const handleScan = useCallback(
    async (code: string) => {
      const parsed = parseScan(code);
      if (parsed.kind === "product" || parsed.kind === "location") {
        feedback("error");
        show({
          tone: "danger",
          text: "กรุณาสแกน QR ของออเดอร์ (O-…) จากใบแพ็กสินค้า",
        });
        return;
      }
      await load(code);
    },
    [load, show],
  );

  const started = useRef(false);
  useEffect(() => {
    if (initialCode && !started.current) {
      started.current = true;
      void load(initialCode);
    }
  }, [initialCode, load]);

  const complete =
    order?.status === "picking" &&
    order.items.length > 0 &&
    order.items.every((line) => line.pickedQty === line.qty);

  async function pack() {
    if (!order) return;
    setBusy(true);
    const result = await markPackedAction({
      orderId: order.id,
      idempotencyKey: keyFor(`pack:${order.id}`),
    });
    setBusy(false);
    if (!result.ok) {
      feedback("error");
      show(describe(result.error));
      return;
    }
    done();
    feedback("success");
    setPacked((current) => [
      { id: order.id, orderNo: order.orderNo },
      ...current,
    ]);
    show({ tone: "success", text: `แพ็กแล้ว ${order.orderNo}` });
    setOrder(null);
  }

  return (
    <ScanLayout
      context="แพ็กสินค้า"
      scanInput={
        <ScanInput
          resetKey={resetKey}
          onScan={handleScan}
          label="สแกน QR ออเดอร์ (O-…) หรือพิมพ์เลขที่ออเดอร์"
        />
      }
      result={<BandView band={band} />}
      action={
        complete ? (
          <Button
            type="button"
            className="h-16 w-full text-lg"
            disabled={busy}
            onClick={() => void pack()}
            data-testid="pack-confirm"
          >
            <PackageIcon aria-hidden="true" />
            {busy ? "กำลังบันทึก…" : "แพ็กแล้ว"}
          </Button>
        ) : order?.status === "packed" ? (
          <Link
            href={`/ship?code=${encodeURIComponent(order.qrCode)}`}
            className="inline-flex h-16 w-full items-center justify-center rounded-full bg-primary text-lg font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            ไปหน้าจัดส่ง
          </Link>
        ) : order &&
          order.status !== "shipped" &&
          order.status !== "cancelled" ? (
          <Link
            href={`/orders/${order.id}/pick`}
            className="inline-flex h-16 w-full items-center justify-center rounded-full bg-primary text-lg font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            ไปหน้าหยิบสินค้า
          </Link>
        ) : null
      }
    >
      <p className="text-[14px] text-muted-foreground">
        <Link href="/ship" className="font-semibold text-info hover:underline">
          ไปหน้าจัดส่ง (สแกนเลขพัสดุ)
        </Link>
      </p>
      {order ? (
        <OrderCard order={order} />
      ) : (
        <p className="text-base text-muted-foreground">
          สแกน QR ที่ใบแพ็กสินค้าเพื่อเริ่มแพ็ก
        </p>
      )}
      {packed.length > 0 ? (
        <section data-testid="packed-list" className="flex flex-col gap-1">
          <h3 className="text-lg font-semibold">
            แพ็กแล้วในรอบนี้ ({packed.length})
          </h3>
          <ul>
            {packed.map((row) => (
              <li key={row.id} className="flex items-center gap-2 text-base">
                <CheckCircle2Icon
                  className="size-5 text-success"
                  aria-hidden="true"
                />
                <span className="font-mono">{row.orderNo}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </ScanLayout>
  );
}

// The shipping scan (/ship): scan the order QR, then the carrier's tracking barcode. The carrier
// is the one used last on this device and can be changed. The order must be packed.
export function ShipStation({ initialCode }: { initialCode?: string }) {
  const [order, setOrder] = useState<OrderBrief | null>(null);
  const [tracking, setTracking] = useState("");
  const [scanned, setScanned] = useState<{ value: string; n: number } | null>(
    null,
  );
  const [shipped, setShipped] = useState<
    { id: string; orderNo: string; trackingNo: string | null }[]
  >([]);
  const { resetKey, scanCompleted } = useScanCompletion();
  const { band, show } = useBand(scanCompleted);

  const load = useCallback(
    async (code: string) => {
      const result = await lookupOrderAction({ code });
      if (!result.ok) {
        feedback("error");
        show(describe(result.error));
        return;
      }
      if (!result.data) {
        feedback("error");
        show({ tone: "danger", text: "ไม่พบออเดอร์นี้", detail: code });
        setOrder(null);
        return;
      }
      if (result.data.status !== "packed") {
        setOrder(null);
        feedback("error");
        show({
          tone: "danger",
          text:
            result.data.status === "shipped"
              ? "ออเดอร์นี้ส่งไปแล้ว"
              : result.data.status === "cancelled"
                ? "ออเดอร์นี้ถูกยกเลิก"
                : "ออเดอร์นี้ยังไม่ได้แพ็ก",
        });
        return;
      }
      setOrder(result.data);
      setTracking("");
      feedback("success");
      show({
        tone: "success",
        text: `ออเดอร์ ${result.data.orderNo}`,
        detail: "สแกนเลขพัสดุของขนส่ง",
      });
    },
    [show],
  );

  const handleScan = useCallback(
    async (code: string) => {
      const parsed = parseScan(code);
      if (parsed.kind === "order") {
        await load(code);
        return;
      }
      if (parsed.kind === "product" || parsed.kind === "location") {
        feedback("error");
        show({ tone: "danger", text: "รหัสนี้ใช้ในหน้านี้ไม่ได้" });
        return;
      }
      if (!order) {
        // Before an order is chosen, a typed order number opens it.
        await load(code);
        return;
      }
      if (!isTrackingNo(code)) {
        feedback("error");
        show({
          tone: "danger",
          text: "เลขพัสดุไม่ถูกต้อง",
          detail: "ใช้ได้เฉพาะตัวอักษร ตัวเลข และขีดกลาง 3-40 ตัว",
        });
        return;
      }
      setScanned((current) => ({ value: code, n: (current?.n ?? 0) + 1 }));
    },
    [load, order, show],
  );

  const started = useRef(false);
  useEffect(() => {
    if (initialCode && !started.current) {
      started.current = true;
      void load(initialCode);
    }
  }, [initialCode, load]);

  return (
    <ScanLayout
      context="จัดส่งสินค้า"
      scanInput={
        <ScanInput
          resetKey={resetKey}
          onScan={handleScan}
          label={
            order
              ? "สแกนเลขพัสดุของขนส่ง"
              : "สแกน QR ออเดอร์ (O-…) หรือพิมพ์เลขที่ออเดอร์"
          }
        />
      }
      result={<BandView band={band} />}
    >
      <p className="text-[14px] text-muted-foreground">
        <Link href="/pack" className="font-semibold text-info hover:underline">
          กลับไปหน้าแพ็ก
        </Link>
      </p>
      {order ? (
        <>
          <OrderCard order={order} />
          <ShipForm
            key={order.id}
            orderId={order.id}
            trackingNo={tracking}
            onTrackingNoChange={setTracking}
            scanned={scanned}
            onShipped={({ trackingNo }) => {
              setShipped((current) => [
                { id: order.id, orderNo: order.orderNo, trackingNo },
                ...current,
              ]);
              show({ tone: "success", text: `ส่งแล้ว ${order.orderNo}` });
              setOrder(null);
              setTracking("");
              setScanned(null);
            }}
          />
        </>
      ) : (
        <p className="text-base text-muted-foreground">
          สแกน QR ออเดอร์ที่แพ็กแล้ว เพื่อบันทึกการส่ง
        </p>
      )}
      {shipped.length > 0 ? (
        <section data-testid="shipped-list" className="flex flex-col gap-1">
          <h3 className="text-lg font-semibold">
            ส่งแล้วในรอบนี้ ({shipped.length})
          </h3>
          <ul>
            {shipped.map((row) => (
              <li key={row.id} className="flex items-center gap-2 text-base">
                <CheckCircle2Icon
                  className="size-5 text-success"
                  aria-hidden="true"
                />
                <span className="font-mono">{row.orderNo}</span>
                <span className="font-mono text-muted-foreground">
                  {row.trackingNo ?? ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </ScanLayout>
  );
}
