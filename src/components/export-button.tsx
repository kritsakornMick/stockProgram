"use client";

import { DownloadIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

// Downloads an Excel export. The file comes from a route handler that checks the caller, limits
// the size and writes the audit log before it sends anything; a refusal arrives as JSON and is
// shown as a message instead of a broken download.
export function ExportButton({
  href,
  label = "ส่งออก Excel",
  variant = "secondary",
}: {
  href: string;
  label?: string;
  variant?: "secondary" | "default";
}) {
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const response = await fetch(href, { cache: "no-store" });
      if (!response.ok) {
        const json = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        toast.error(json?.error ?? "ส่งออกไม่สำเร็จ กรุณาลองใหม่");
        return;
      }
      const disposition = response.headers.get("content-disposition") ?? "";
      const name =
        /filename="([A-Za-z0-9_.-]+)"/.exec(disposition)?.[1] ?? "export.xlsx";
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast.error("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      type="button"
      variant={variant}
      onClick={download}
      disabled={busy}
      data-testid="export-button"
    >
      <DownloadIcon aria-hidden="true" />
      {busy ? "กำลังสร้างไฟล์…" : label}
    </Button>
  );
}
