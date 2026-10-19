"use client";

import { CameraIcon, XIcon } from "lucide-react";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cleanScan } from "@/lib/qr";
import { createScanDeduper } from "@/lib/scan-dedupe";

// The scan field of every scan screen (docs/phase-2 B1, DESIGN §5.2).
//  * A keyboard-wedge scanner types the code and presses Enter.
//  * "สแกนด้วยกล้อง" opens an inline camera panel (no modal). The camera stops after a scan and
//    when the component unmounts.
//  * It keeps the focus so the next scan lands here, but never takes it from another field the
//    user is typing in (quantity, lot, note ...).
//  * The same code twice within 1.5 seconds is ignored while its scan is still being handled; a
//    screen that finishes a scan calls scanCompleted() (useScanCompletion) to clear this.
// The code is passed on cleaned (control characters removed, upper case); it is still untrusted
// input and the caller must look it up on the server.
//
// A screen can turn the field into a combobox (the quick receive screen suggests products while
// typing): it passes `onTextChange` to follow what is typed, `onKeyDownIntercept` to take keys
// such as the arrows and Enter, `inputProps` for the ARIA attributes, `actions` for more buttons
// beside the camera one and `popup` for the list. Without them the field works as before: a
// scanner types fast and presses Enter, which is never held back by the list.
export type ScanInputHandle = { focus: () => void; clear: () => void };

export function ScanInput({
  onScan,
  label = "สแกนหรือพิมพ์รหัส",
  placeholder = "สแกนหรือพิมพ์ แล้วกด Enter",
  disabled = false,
  id = "scan-input",
  resetKey = 0,
  holdFocus = true,
  onTextChange,
  onKeyDownIntercept,
  onFieldFocus,
  onFieldBlur,
  inputProps,
  actions,
  popup,
  ref,
}: {
  onScan: (code: string) => void | Promise<void>;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  // Change this value when the screen has finished with a scan (saved, cancelled or an error was
  // shown): the de-duplication window is cleared so the same code can be scanned again at once.
  resetKey?: number;
  // false while something else (a dialog) must keep the focus.
  holdFocus?: boolean;
  onTextChange?: (value: string) => void;
  // Return true when the key was handled; the field then skips its own handling (Enter = scan).
  onKeyDownIntercept?: (event: KeyboardEvent<HTMLInputElement>) => boolean;
  onFieldFocus?: () => void;
  onFieldBlur?: () => void;
  inputProps?: Pick<
    ComponentProps<"input">,
    | "role"
    | "aria-expanded"
    | "aria-controls"
    | "aria-activedescendant"
    | "aria-autocomplete"
    | "aria-haspopup"
  >;
  actions?: ReactNode;
  popup?: ReactNode;
  ref?: Ref<ScanInputHandle>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const onTextChangeRef = useRef(onTextChange);
  useEffect(() => {
    onTextChangeRef.current = onTextChange;
  });
  useImperativeHandle(
    ref,
    () => ({
      focus: () => inputRef.current?.focus(),
      clear: () => {
        if (inputRef.current) inputRef.current.value = "";
        onTextChangeRef.current?.("");
      },
    }),
    [],
  );
  const dedupe = useRef(createScanDeduper());
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  useEffect(() => {
    dedupe.current.reset();
  }, [resetKey]);

  const handle = useCallback(
    (raw: string) => {
      const code = cleanScan(raw);
      if (code === "") return;
      if (!dedupe.current(code)) return;
      void onScan(code);
    },
    [onScan],
  );

  // Keep focus here unless the user is working in another field.
  useEffect(() => {
    const input = inputRef.current;
    if (!input || disabled || !holdFocus) return;
    const reclaim = () => {
      const active = document.activeElement;
      const typing =
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLSelectElement;
      if (!typing || active === input) input.focus();
    };
    reclaim();
    const timer = window.setInterval(reclaim, 1500);
    window.addEventListener("focus", reclaim);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", reclaim);
    };
  }, [disabled, holdFocus]);

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-base font-semibold">
        {label}
      </label>
      {/* On a phone the input is full width and the camera button has its own row. */}
      <div className="flex flex-col gap-2 md:flex-row">
        <Input
          id={id}
          ref={inputRef}
          data-testid="scan-input"
          className="h-14 w-full font-mono text-lg md:flex-1"
          placeholder={placeholder}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          disabled={disabled}
          {...inputProps}
          onChange={(event) => onTextChange?.(event.target.value)}
          onFocus={onFieldFocus}
          onBlur={onFieldBlur}
          onKeyDown={(event) => {
            if (onKeyDownIntercept?.(event)) return;
            if (event.key !== "Enter") return;
            event.preventDefault();
            const input = event.currentTarget;
            const value = input.value;
            input.value = "";
            onTextChange?.("");
            handle(value);
          }}
        />
        <Button
          type="button"
          variant="secondary"
          className="h-14 w-full px-4 md:w-auto"
          disabled={disabled}
          onClick={() => {
            setCameraError(null);
            setCameraOpen((open) => !open);
          }}
        >
          {cameraOpen ? (
            <XIcon aria-hidden="true" />
          ) : (
            <CameraIcon aria-hidden="true" />
          )}
          {cameraOpen ? "ปิดกล้อง" : "สแกนด้วยกล้อง"}
        </Button>
        {actions}
      </div>
      {cameraError ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {cameraError}
        </p>
      ) : null}
      {cameraOpen ? (
        <CameraPanel
          onCode={(code) => {
            setCameraOpen(false);
            handle(code);
          }}
          onError={(message) => {
            setCameraError(message);
            setCameraOpen(false);
          }}
        />
      ) : null}
      {popup}
    </div>
  );
}

// Inline camera preview. The decoder library is loaded only when the camera is opened.
function CameraPanel({
  onCode,
  onError,
}: {
  onCode: (code: string) => void;
  onError: (message: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onCodeRef = useRef(onCode);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onCodeRef.current = onCode;
    onErrorRef.current = onError;
  });

  useEffect(() => {
    let stopped = false;
    let stop: (() => void) | null = null;

    async function start() {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        onErrorRef.current(
          "เปิดกล้องไม่ได้ เพราะหน้านี้ไม่ได้เปิดผ่าน HTTPS (ดูวิธีทดสอบในคู่มือ README) ใช้เครื่องสแกนหรือพิมพ์รหัสแทนได้",
        );
        return;
      }
      try {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        const reader = new BrowserMultiFormatReader();
        const video = videoRef.current;
        if (!video || stopped) return;
        const controls = await reader.decodeFromVideoDevice(
          undefined,
          video,
          (result, _error, scanControls) => {
            if (!result || stopped) return;
            stopped = true;
            scanControls.stop();
            onCodeRef.current(result.getText());
          },
        );
        stop = () => controls.stop();
        if (stopped) controls.stop();
      } catch {
        if (!stopped) {
          onErrorRef.current(
            "เปิดกล้องไม่สำเร็จ กรุณาอนุญาตการใช้กล้อง หรือใช้เครื่องสแกนแทน",
          );
        }
      }
    }
    void start();

    return () => {
      stopped = true;
      stop?.();
    };
  }, []);

  return (
    <div className="overflow-hidden rounded-md border border-border bg-charcoal">
      <video
        ref={videoRef}
        className="aspect-video w-full object-cover"
        muted
        playsInline
        data-testid="camera-preview"
      />
    </div>
  );
}

// For the screen that owns a ScanInput: call scanCompleted() whenever it has finished with a scan
// (saved, cancelled or showed an error) and pass resetKey to the ScanInput.
export function useScanCompletion(): {
  resetKey: number;
  scanCompleted: () => void;
} {
  const [resetKey, setResetKey] = useState(0);
  const scanCompleted = useCallback(() => setResetKey((key) => key + 1), []);
  return { resetKey, scanCompleted };
}
