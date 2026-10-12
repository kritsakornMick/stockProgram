"use client";

import { TruckIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  FormField,
  FormMessage,
  NativeSelect,
} from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { markShippedAction } from "@/features/orders/actions";
import { useRequestKey } from "@/features/stock/hooks";
import { CARRIERS } from "@/lib/carriers";
import type { ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";

const STORAGE_KEY = "fulfillment.lastCarrier";

function readLastCarrier(): string {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return CARRIERS.some((carrier) => carrier.code === value)
      ? (value as string)
      : "FLASH";
  } catch {
    return "FLASH";
  }
}

function rememberCarrier(code: string) {
  try {
    window.localStorage.setItem(STORAGE_KEY, code);
  } catch {
    // The remembered carrier is a convenience only.
  }
}

// Marks a packed order as shipped: the carrier (the last one used is remembered on this device)
// and the carrier's tracking number. A tracking number can also be scanned or typed first and
// passed in as `trackingNo`.
export function ShipForm({
  orderId,
  trackingNo,
  onTrackingNoChange,
  onShipped,
  autoFocusTracking = false,
  scanned = null,
}: {
  orderId: string;
  trackingNo?: string;
  onTrackingNoChange?: (value: string) => void;
  onShipped: (info: { trackingNo: string | null }) => void;
  autoFocusTracking?: boolean;
  // A tracking number just scanned from the carrier label: it is saved at once.
  scanned?: { value: string; n: number } | null;
}) {
  const [carrier, setCarrier] = useState("FLASH");
  const [other, setOther] = useState("");
  const [localTracking, setLocalTracking] = useState("");
  const [error, setError] = useState<ActionError | null>(null);
  const [busy, setBusy] = useState(false);
  const { keyFor, done } = useRequestKey();
  const tracking = trackingNo ?? localTracking;

  useEffect(() => {
    // The remembered carrier can only be read in the browser, after the first render.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time read of browser storage
    setCarrier(readLastCarrier());
  }, []);

  async function submit(scannedTracking?: string) {
    setBusy(true);
    setError(null);
    const request = {
      orderId,
      carrier,
      carrierOther: carrier === "OTHER" ? other.trim() : null,
      trackingNo:
        (scannedTracking ?? tracking).trim() === ""
          ? null
          : (scannedTracking ?? tracking).trim(),
    };
    const result = await markShippedAction({
      ...request,
      idempotencyKey: keyFor(JSON.stringify(request)),
    });
    setBusy(false);
    if (!result.ok) {
      feedback("error");
      setError(result.error);
      return;
    }
    done();
    rememberCarrier(carrier);
    feedback("success");
    onShipped(result.data);
  }

  const lastScan = useRef(0);
  useEffect(() => {
    if (!scanned || scanned.n === lastScan.current) return;
    lastScan.current = scanned.n;
    setLocalTracking(scanned.value);
    onTrackingNoChange?.(scanned.value);
    void submit(scanned.value);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per scan
  }, [scanned]);

  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      data-testid="ship-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void submit();
      }}
    >
      {error ? (
        <FormMessage>{error.detail ?? error.message}</FormMessage>
      ) : null}
      <FormField label="ขนส่ง" htmlFor="ship-carrier">
        <NativeSelect
          id="ship-carrier"
          value={carrier}
          className="h-14"
          onChange={(event) => setCarrier(event.target.value)}
        >
          {CARRIERS.map((item) => (
            <option key={item.code} value={item.code}>
              {item.label}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      {carrier === "OTHER" ? (
        <FormField label="ชื่อขนส่ง" htmlFor="ship-other" required>
          <Input
            id="ship-other"
            value={other}
            onChange={(event) => setOther(event.target.value)}
            autoComplete="off"
          />
        </FormField>
      ) : null}
      <FormField
        label={
          carrier === "OWN"
            ? "เลขอ้างอิง (ถ้ามี เช่น เลขเที่ยวรถ)"
            : "เลขพัสดุของขนส่ง"
        }
        htmlFor="ship-tracking"
        required={carrier !== "OWN"}
      >
        <Input
          id="ship-tracking"
          data-testid="ship-tracking"
          value={tracking}
          autoFocus={autoFocusTracking}
          className="h-14 font-mono text-lg"
          onChange={(event) => {
            const value = event.target.value
              .toUpperCase()
              .replace(/[^A-Z0-9-]/g, "");
            setLocalTracking(value);
            onTrackingNoChange?.(value);
          }}
          autoComplete="off"
        />
      </FormField>
      <Button
        type="submit"
        className="h-14 text-lg"
        disabled={busy}
        data-testid="ship-confirm"
      >
        <TruckIcon aria-hidden="true" />
        {busy ? "กำลังบันทึก…" : "จัดส่งแล้ว"}
      </Button>
    </form>
  );
}
