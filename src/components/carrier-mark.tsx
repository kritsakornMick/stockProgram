import { carrierShortLabel } from "@/lib/carriers";
import { cn } from "@/lib/utils";

// The logo of a carrier when its image is in public/carriers/<CODE>.png (listed in LOGOS, with the
// size of the file), otherwise a short mark drawn from text. To add a logo: put the file there and
// add its size here.
const LOGOS: Record<string, { width: number; height: number }> = {
  THAIPOST: { width: 166, height: 124 },
};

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
  const logo = LOGOS[code];
  if (logo) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a small static file of public/carriers; next/image would add nothing
      <img
        src={`/carriers/${code}.png`}
        alt={carrierShortLabel(code)}
        width={logo.width}
        height={logo.height}
        className={cn(
          "h-10 w-auto shrink-0 self-start object-contain object-left mix-blend-multiply",
          className,
        )}
        data-testid="carrier-mark"
      />
    );
  }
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
