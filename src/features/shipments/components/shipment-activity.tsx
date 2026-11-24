"use client";

import { SaveIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormField, FormMessage } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOnline } from "@/lib/realtime/online";
import { useRequestKey } from "@/features/stock/hooks";
import { setShipmentActivityAction } from "../actions";

export function ShipmentActivity({
  issueId,
  activityRef,
  cancelled,
}: {
  issueId: string;
  activityRef: string | null;
  cancelled: boolean;
}) {
  const [value, setValue] = useState(activityRef ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const router = useRouter();
  const online = useOnline();
  const { keyFor, done } = useRequestKey();
  return (
    <form
      className="flex max-w-xl flex-col gap-3 rounded-xl border border-border bg-card p-4"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy || cancelled || !online) return;
        setBusy(true);
        setError(null);
        setSaved(false);
        const request = { issueId, activityRef: value.trim() || null };
        try {
          const result = await setShipmentActivityAction({
            ...request,
            idempotencyKey: keyFor(JSON.stringify(request)),
          });
          if (!result.ok) {
            setError(result.error.message);
            return;
          }
          done();
          setSaved(true);
          router.refresh();
        } catch {
          setError("บันทึกกิจกรรมไม่สำเร็จ กรุณาลองใหม่");
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormField label="กิจกรรม / แคมเปญ" htmlFor="edit-shipment-activity">
        <Input
          id="edit-shipment-activity"
          value={value}
          maxLength={200}
          disabled={busy || cancelled}
          onChange={(event) => {
            setValue(event.target.value);
            setSaved(false);
          }}
          placeholder="เช่น แจกงาน Pet Expo"
        />
      </FormField>
      {error ? <FormMessage>{error}</FormMessage> : null}
      {saved ? (
        <p role="status" className="text-success">
          บันทึกกิจกรรมแล้ว
        </p>
      ) : null}
      {!cancelled ? (
        <Button type="submit" variant="secondary" disabled={busy || !online}>
          <SaveIcon aria-hidden="true" />
          {busy ? "กำลังบันทึก…" : "บันทึกกิจกรรม"}
        </Button>
      ) : null}
    </form>
  );
}
