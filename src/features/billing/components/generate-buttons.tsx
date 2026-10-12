"use client";

import { CalculatorIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { FormMessage } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import {
  generateAllDraftsAction,
  generateDraftAction,
} from "@/features/billing/actions";
import { useRequestKey } from "@/features/stock/hooks";
import type { ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";

// "สร้างฉบับร่าง" for one customer: computes the month from the ledger and the orders and opens the
// invoice. A draft that exists is replaced by the new computation (its manual charges stay).
export function GenerateDraftButton({
  customerId,
  customerCode,
  month,
  label,
  variant = "secondary",
}: {
  customerId: string;
  customerCode: string;
  month: string;
  label: string;
  variant?: "secondary" | "default";
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const { keyFor, done } = useRequestKey();

  async function generate() {
    setBusy(true);
    setError(null);
    const result = await generateDraftAction({
      customerId,
      month,
      idempotencyKey: keyFor(`generate:${customerId}:${month}`),
    });
    setBusy(false);
    if (!result.ok) {
      feedback("error");
      setError(result.error);
      return;
    }
    done();
    feedback("success");
    router.push(`/admin/billing/invoices/${result.data.id}`);
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button"
        variant={variant}
        size="sm"
        disabled={busy}
        onClick={() => void generate()}
        data-testid={`generate-${customerCode}`}
      >
        <CalculatorIcon aria-hidden="true" />
        {busy ? "กำลังคำนวณ…" : label}
      </Button>
      {error ? (
        <p
          role="alert"
          className="max-w-56 text-right text-sm font-medium text-danger"
        >
          {error.message}
        </p>
      ) : null}
    </div>
  );
}

// Drafts for every active customer that has no finalized invoice for the month.
export function GenerateAllButton({ month }: { month: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const [failures, setFailures] = useState<string[]>([]);
  const { keyFor, done } = useRequestKey();

  async function generate() {
    setBusy(true);
    setError(null);
    setFailures([]);
    const result = await generateAllDraftsAction({
      month,
      idempotencyKey: keyFor(`generate-all:${month}`),
    });
    setBusy(false);
    if (!result.ok) {
      feedback("error");
      setError(result.error);
      return;
    }
    done();
    feedback(result.data.failed.length > 0 ? "warning" : "success");
    toast.success(
      `สร้างฉบับร่างแล้ว ${result.data.done.toLocaleString("th-TH")} ร้าน (ข้าม ${result.data.skipped.toLocaleString("th-TH")} ร้านที่ออกใบแจ้งแล้ว)`,
    );
    setFailures(
      result.data.failed.map((item) => `${item.code}: ${item.message}`),
    );
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        disabled={busy}
        onClick={() => void generate()}
        data-testid="generate-all"
      >
        <CalculatorIcon aria-hidden="true" />
        {busy ? "กำลังคำนวณทุกร้าน…" : "สร้างฉบับร่างทุกร้าน"}
      </Button>
      {error ? <FormMessage>{error.message}</FormMessage> : null}
      {failures.length > 0 ? (
        <FormMessage>{failures.join(" · ")}</FormMessage>
      ) : null}
    </div>
  );
}
