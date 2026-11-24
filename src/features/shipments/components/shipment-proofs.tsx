"use client";

import {
  CameraIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  FileTextIcon,
  ImageIcon,
  ImageOffIcon,
  Maximize2Icon,
  PaperclipIcon,
  Trash2Icon,
} from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { FormMessage } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { compressImage } from "@/lib/image-compress";
import { useOnline } from "@/lib/realtime/online";
import { MAX_PROOF_BYTES, type ProofItem } from "../proof-file";

export function ShipmentProofs({
  issueId,
  proofs,
  editable = false,
  uploadEnabled = false,
  cancelled = false,
}: {
  issueId: string;
  proofs: ProofItem[] | null;
  editable?: boolean;
  uploadEnabled?: boolean;
  cancelled?: boolean;
}) {
  const router = useRouter();
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const deleteKeys = useRef(new Map<string, string>());
  const pendingUpload = useRef<FormData | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  // The photo open in the large view (an index into the photos, PDFs are opened as files).
  const [viewing, setViewing] = useState<number | null>(null);
  async function sendUpload(form: FormData) {
    const response = await fetch(`/api/shipments/${issueId}/proofs`, {
      method: "POST",
      body: form,
    });
    const body = (await response.json()) as { ok?: boolean; error?: string };
    if (!response.ok || !body.ok) {
      setError(body.error ?? "อัปโหลดหลักฐานไม่สำเร็จ");
      setCanRetry(true);
      return;
    }
    pendingUpload.current = null;
    setCanRetry(false);
    setNote("");
    router.refresh();
  }
  async function retryUpload() {
    if (busy || !online || !pendingUpload.current) return;
    setBusy(true);
    setError(null);
    try {
      await sendUpload(pendingUpload.current);
    } catch {
      setError("ส่งหลักฐานไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ต");
    } finally {
      setBusy(false);
    }
  }
  async function upload(file: File | undefined) {
    if (!file || busy || !online) return;
    if (file.type === "application/pdf" && file.size > MAX_PROOF_BYTES) {
      setError("ไฟล์ใหญ่เกิน 5 MB");
      return;
    }
    if (file.type !== "application/pdf" && !file.type.startsWith("image/")) {
      setError("กรุณาเลือกรูปภาพหรือ PDF");
      return;
    }
    setBusy(true);
    setError(null);
    setCanRetry(false);
    pendingUpload.current = null;
    try {
      const form = new FormData();
      if (file.type === "application/pdf") {
        form.append("file", file);
      } else {
        const compressed = await compressImage(file);
        form.append(
          "file",
          new File(
            [compressed.blob],
            compressed.type === "image/webp" ? "proof.webp" : "proof.jpg",
            { type: compressed.type },
          ),
        );
      }
      form.append("note", note);
      form.append("idempotencyKey", crypto.randomUUID());
      pendingUpload.current = form;
      await sendUpload(form);
    } catch {
      setError("แนบหลักฐานไม่สำเร็จ กรุณาตรวจสอบไฟล์และอินเทอร์เน็ต");
      setCanRetry(pendingUpload.current !== null);
    } finally {
      setBusy(false);
    }
  }
  async function remove(proofId: string) {
    if (busy || !online) return;
    setBusy(true);
    setError(null);
    let key = deleteKeys.current.get(proofId);
    if (!key) {
      key = crypto.randomUUID();
      deleteKeys.current.set(proofId, key);
    }
    try {
      const response = await fetch(
        `/api/shipments/${issueId}/proofs/${proofId}`,
        { method: "DELETE", headers: { "Idempotency-Key": key } },
      );
      const body = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok || !body.ok) {
        setError(body.error ?? "ลบหลักฐานไม่สำเร็จ");
        return;
      }
      setRemoving(null);
      router.refresh();
    } catch {
      setError("ลบหลักฐานไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ต");
    } finally {
      setBusy(false);
    }
  }
  const images = (proofs ?? []).filter(
    (proof) => proof.contentType !== "application/pdf",
  );
  const viewed = viewing === null ? undefined : images[viewing];
  const proofNumber = (id: string) =>
    (proofs ?? []).findIndex((proof) => proof.id === id) + 1;
  function step(by: number) {
    if (viewing === null || images.length === 0) return;
    setViewing((viewing + by + images.length) % images.length);
  }
  return (
    <section
      id="proofs"
      className="flex scroll-mt-4 flex-col gap-4 rounded-xl border border-border bg-card p-4 md:p-5"
      data-testid="shipment-proofs"
    >
      <h2 className="flex items-center gap-2 text-[18px] font-semibold md:text-[20px]">
        <ImageIcon
          className="size-5 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        หลักฐานการส่งมอบ{" "}
        {proofs ? `(${proofs.length}${editable ? "/5" : ""})` : ""}
      </h2>
      {error ? <FormMessage>{error}</FormMessage> : null}
      {editable && canRetry ? (
        <Button
          type="button"
          variant="secondary"
          disabled={busy || !online}
          onClick={() => void retryUpload()}
        >
          ลองส่งหลักฐานอีกครั้ง
        </Button>
      ) : null}
      {proofs === null ? (
        <p role="alert" className="text-danger">
          โหลดหลักฐานไม่สำเร็จ กรุณาลองใหม่
        </p>
      ) : proofs.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-4 py-8 text-center">
          <ImageOffIcon
            className="size-7 text-muted-foreground"
            aria-hidden="true"
          />
          <p className="font-semibold">ยังไม่มีหลักฐานการส่งมอบ</p>
          <p className="text-[14px] text-muted-foreground">
            {editable
              ? "ถ่ายรูปหรือแนบไฟล์หลักฐานได้ด้านล่าง"
              : "คลังจะแนบรูปหรือเอกสารหลักฐานเมื่อส่งของถึงผู้รับ"}
          </p>
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {proofs.map((proof, index) => {
            const href = `/api/shipments/${issueId}/proofs/${proof.id}`;
            const pdf = proof.contentType === "application/pdf";
            const imageIndex = images.findIndex((item) => item.id === proof.id);
            return (
              <li
                key={proof.id}
                className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card"
                data-testid="shipment-proof"
              >
                <div className="relative aspect-[4/3] bg-muted">
                  {pdf ? (
                    <span className="flex size-full flex-col items-center justify-center gap-2 text-[14px] text-muted-foreground">
                      <FileTextIcon className="size-8" aria-hidden="true" />
                      หลักฐาน {index + 1}.pdf
                    </span>
                  ) : (
                    <>
                      <Image
                        src={href}
                        alt={`หลักฐานการส่งมอบ ${index + 1}`}
                        width={320}
                        height={240}
                        unoptimized
                        className="size-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => setViewing(imageIndex)}
                        aria-label={`ดูหลักฐาน ${index + 1} ขนาดใหญ่`}
                        className="absolute inset-0 cursor-zoom-in outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                      >
                        <span className="absolute right-2 bottom-2 flex size-8 items-center justify-center rounded-full bg-card/90 text-foreground shadow-sm">
                          <Maximize2Icon
                            className="size-4"
                            aria-hidden="true"
                          />
                        </span>
                      </button>
                    </>
                  )}
                </div>
                <div className="flex flex-1 flex-col gap-1 p-2.5">
                  {proof.note ? (
                    <p className="line-clamp-2 text-[14px] break-words">
                      {proof.note}
                    </p>
                  ) : null}
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-auto inline-flex min-h-11 items-center gap-1.5 text-[14px] font-semibold text-primary-hover underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring md:min-h-9"
                    data-testid="proof-open"
                  >
                    <ExternalLinkIcon
                      className="size-4 shrink-0"
                      aria-hidden="true"
                    />
                    เปิด / ดาวน์โหลด
                    <span className="sr-only"> หลักฐาน {index + 1}</span>
                  </a>
                  {editable ? (
                    removing === proof.id ? (
                      <div className="flex flex-col gap-2">
                        <p>ยืนยันลบหลักฐานนี้?</p>
                        <Button
                          type="button"
                          variant="danger"
                          disabled={busy || !online}
                          onClick={() => void remove(proof.id)}
                        >
                          ยืนยันลบหลักฐาน
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => setRemoving(null)}
                        >
                          ยกเลิก
                        </Button>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={busy || !online}
                        onClick={() => setRemoving(proof.id)}
                      >
                        <Trash2Icon aria-hidden="true" />
                        ลบหลักฐาน
                      </Button>
                    )
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Dialog
        open={viewed !== undefined}
        onOpenChange={(open) => {
          if (!open) setViewing(null);
        }}
      >
        {viewed ? (
          <DialogContent
            className="sm:max-w-3xl"
            data-testid="proof-lightbox"
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") step(1);
              if (event.key === "ArrowLeft") step(-1);
            }}
          >
            <DialogTitle className="pr-16">
              หลักฐานการส่งมอบ {proofNumber(viewed.id)}
            </DialogTitle>
            <DialogDescription>
              {images.length > 1
                ? `รูปที่ ${(viewing ?? 0) + 1} จาก ${images.length}`
                : "รูปหลักฐานขนาดใหญ่"}
              {viewed.note ? ` · ${viewed.note}` : ""}
            </DialogDescription>
            <Image
              src={`/api/shipments/${issueId}/proofs/${viewed.id}`}
              alt={`หลักฐานการส่งมอบ ${proofNumber(viewed.id)} ขนาดใหญ่`}
              width={1200}
              height={900}
              unoptimized
              className="mx-auto h-auto max-h-[65vh] w-auto max-w-full rounded-lg bg-muted object-contain"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              {images.length > 1 ? (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => step(-1)}
                  >
                    <ChevronLeftIcon aria-hidden="true" />
                    ก่อนหน้า
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => step(1)}
                  >
                    ถัดไป
                    <ChevronRightIcon aria-hidden="true" />
                  </Button>
                </div>
              ) : (
                <span />
              )}
              <a
                href={`/api/shipments/${issueId}/proofs/${viewed.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-primary-hover underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ExternalLinkIcon className="size-4" aria-hidden="true" />
                เปิด / ดาวน์โหลดไฟล์เต็ม
              </a>
            </div>
          </DialogContent>
        ) : null}
      </Dialog>
      {editable && !uploadEnabled ? (
        <p className="text-muted-foreground">
          ยังไม่ได้ตั้งค่า Cloudflare R2 สำหรับแนบหลักฐาน
        </p>
      ) : null}
      {editable &&
      uploadEnabled &&
      !cancelled &&
      proofs !== null &&
      proofs.length < 5 ? (
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5 font-semibold">
            หมายเหตุหลักฐาน
            <Input
              value={note}
              maxLength={200}
              disabled={busy}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={busy || !online}
              onClick={() => cameraRef.current?.click()}
            >
              <CameraIcon aria-hidden="true" />
              ถ่ายรูปหลักฐาน
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={busy || !online}
              onClick={() => fileRef.current?.click()}
            >
              <PaperclipIcon aria-hidden="true" />
              แนบรูป / PDF
            </Button>
          </div>
          <p role="status" className="text-muted-foreground">
            {busy
              ? "กำลังบันทึกหลักฐาน…"
              : "สูงสุด 5 ไฟล์ ไฟล์ละไม่เกิน 5 MB รูปย่อเหลือไม่เกิน 1600 พิกเซล"}
          </p>
          <input
            ref={fileRef}
            type="file"
            accept="image/*,application/pdf"
            className="sr-only"
            aria-label="ไฟล์หลักฐาน"
            data-testid="proof-file-input"
            onChange={(event) => {
              void upload(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            aria-label="ถ่ายรูปหลักฐาน"
            onChange={(event) => {
              void upload(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </div>
      ) : null}
    </section>
  );
}
