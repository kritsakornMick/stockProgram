"use client";

import { CameraIcon, FileIcon, PaperclipIcon, Trash2Icon } from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { FormMessage } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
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
  return (
    <section
      id="proofs"
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4"
      data-testid="shipment-proofs"
    >
      <h2 className="text-[22px] font-semibold">
        หลักฐานการส่งมอบ {proofs ? `(${proofs.length}/5)` : ""}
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
        <p role="alert">โหลดหลักฐานไม่สำเร็จ กรุณาลองใหม่</p>
      ) : proofs.length === 0 ? (
        <p className="text-muted-foreground">ยังไม่มีหลักฐานการส่งมอบ</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {proofs.map((proof, index) => {
            const href = `/api/shipments/${issueId}/proofs/${proof.id}`;
            return (
              <li
                key={proof.id}
                className="flex flex-col gap-2 rounded-xl border border-border p-3"
                data-testid="shipment-proof"
              >
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-12 flex-col gap-2 text-info hover:underline"
                  data-testid="proof-open"
                >
                  {proof.contentType === "application/pdf" ? (
                    <span className="flex h-32 items-center justify-center gap-2">
                      <FileIcon aria-hidden="true" />
                      หลักฐาน {index + 1}.pdf
                    </span>
                  ) : (
                    <Image
                      src={href}
                      alt={`หลักฐานการส่งมอบ ${index + 1}`}
                      width={240}
                      height={160}
                      unoptimized
                      className="h-40 w-full rounded-lg object-contain"
                    />
                  )}
                  เปิด / ดาวน์โหลดหลักฐาน {index + 1}
                </a>
                {proof.note ? (
                  <p className="break-words">{proof.note}</p>
                ) : null}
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
              </li>
            );
          })}
        </ul>
      )}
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
