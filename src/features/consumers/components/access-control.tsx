"use client";
import { useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { useConsumerApi } from "./use-consumer-api";
export function ConsumerAccessControl({
  id,
  allowed,
}: {
  id: string;
  allowed: boolean;
}) {
  const api = useConsumerApi();
  const [checked, setChecked] = useState(allowed);
  return (
    <section className="flex max-w-xl flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <h2 className="text-xl font-semibold">สิทธิ์ฐานข้อมูลผู้บริโภค</h2>
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => setChecked(e.target.checked)}
          disabled={api.pending}
        />
        เข้าถึงฐานข้อมูลผู้บริโภค
      </label>
      <Button
        disabled={api.pending}
        onClick={() =>
          api.run(async () => {
            await api.call(
              "set_consumer_access",
              { p_user_id: id, p_allowed: checked },
              z.unknown(),
            );
            api.resetKeys();
            api.setNotice("บันทึกสิทธิ์แล้ว");
          })
        }
      >
        บันทึกสิทธิ์ผู้บริโภค
      </Button>
      {api.error ? (
        <p role="alert" className="text-danger">
          {api.error}
        </p>
      ) : null}
      {api.notice ? <p role="status">{api.notice}</p> : null}
    </section>
  );
}
