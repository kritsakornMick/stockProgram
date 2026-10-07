import { cn } from "@/lib/utils";

export type BrandMarkVariant = "color" | "light" | "black";

const FACES = {
  color: {
    top: "fill-brand",
    dark: "fill-logo-dark",
    light: "fill-logo-light",
  },
  light: {
    top: "fill-background",
    dark: "fill-background",
    light: "fill-background",
  },
  black: { top: "fill-black", dark: "fill-black", light: "fill-black" },
} as const;

// The Pinnacle Express mark, recreated as SVG (docs/DESIGN.md §0). `light` is the single-colour
// version for the charcoal sidebar, `black` is for print. Never stretch, recolor or add effects.
export function BrandMark({
  variant = "color",
  className,
}: {
  variant?: BrandMarkVariant;
  className?: string;
}) {
  const faces = FACES[variant];
  return (
    <svg
      viewBox="2.1 8 250.5 168"
      aria-hidden="true"
      className={cn("h-8 w-auto shrink-0", className)}
    >
      <polygon
        points="248.6,92 168.9,138 168.9,172 248.6,126"
        className={faces.light}
      />
      <polygon
        points="168.9,138 134.2,118 134.2,152 168.9,172"
        className={faces.dark}
      />
      <polygon
        points="179.3,92 110,52 110,86 179.3,126"
        className={faces.dark}
      />
      <polygon
        points="110,52 40.7,92 40.7,126 110,86"
        className={faces.light}
      />
      <polygon
        points="40.7,92 6.1,72 6.1,106 40.7,126"
        className={faces.dark}
      />
      <polygon
        points="110,12 248.6,92 168.9,138 134.2,118 179.3,92 110,52 40.7,92 6.1,72"
        className={faces.top}
      />
    </svg>
  );
}

// Mark + typeset wordmark. The raster logo's own text is not shown in the app.
export function BrandLockup({
  variant = "color",
  className,
}: {
  variant?: BrandMarkVariant;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <BrandMark variant={variant} />
      <span className="text-lg leading-none font-bold">Pinnacle Express</span>
    </span>
  );
}
