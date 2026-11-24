import { carrierShortLabel } from "@/lib/carriers";
import { cn } from "@/lib/utils";

// A short mark for each carrier code, drawn from text (the carriers' own logos are trademarks and
// are not part of the app; put image files in public/carriers/ to replace these marks).
const MARKS: Record<string, string> = {
  FLASH: "FL",
  JT: "J&T",
  KERRY: "KEX",
  THAIPOST: "ปณ.",
  SPX: "SPX",
  NINJA: "NV",
  BEST: "BE",
  LALAMOVE: "LL",
  OWN: "รถ",
};

function markOf(code: string): string {
  return (
    MARKS[code] ?? Array.from(code.trim()).slice(0, 2).join("").toUpperCase()
  );
}

// The carrier mark and its name, side by side.
export function CarrierMark({
  code,
  className,
}: {
  code: string | null | undefined;
  className?: string;
}) {
  if (!code) return <span className="text-muted-foreground">-</span>;
  return (
    <span
      className={cn("inline-flex items-center gap-2", className)}
      data-testid="carrier-mark"
    >
      <span
        aria-hidden="true"
        className="flex h-7 min-w-9 items-center justify-center rounded-md bg-primary-soft px-1.5 text-[12px] font-bold text-primary"
      >
        {markOf(code)}
      </span>
      <span className="font-semibold">{carrierShortLabel(code)}</span>
    </span>
  );
}
