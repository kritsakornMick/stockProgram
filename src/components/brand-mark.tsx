import { cn } from "@/lib/utils";

export type BrandMarkVariant = "color" | "light" | "black";

const FACES = {
  color: {
    top: "fill-brand",
    dark: "fill-logo-dark",
    light: "fill-logo-light",
    line: "stroke-[#1a1a1a]",
  },
  light: {
    top: "fill-background",
    dark: "fill-background",
    light: "fill-background",
    line: "stroke-transparent",
  },
  black: {
    top: "fill-black",
    dark: "fill-black",
    light: "fill-black",
    line: "stroke-transparent",
  },
} as const;

// Side faces of the extruded mark, painted back to front ("dark" faces look down-left, "light"
// faces look down-right). The top face is drawn last.
const SIDES: ReadonlyArray<{ points: string; face: "dark" | "light" }> = [
  { points: "233,116 210,95 210,145 233,166", face: "dark" },
  { points: "301,167 271,143 271,193 301,217", face: "dark" },
  { points: "271,143 187,209 187,259 271,193", face: "light" },
  { points: "187,209 148,181 148,231 187,259", face: "dark" },
  { points: "404,185 372,209 372,259 404,235", face: "light" },
  { points: "372,209 346,194 346,244 372,259", face: "dark" },
  { points: "346,194 259,261 259,311 346,244", face: "light" },
  { points: "259,261 221,236 221,286 259,311", face: "dark" },
];
const TOP =
  "243,70 404,185 372,209 346,194 259,261 221,236 301,167 271,143 187,209 148,181 233,116 210,95";

// The company mark (isometric block, teal top, grey sides), vectorised from the original raster
// logo (assets/brand/logo-original.png) by tracing the teal top face and extruding it straight
// down. `light` is the single-colour version for dark backgrounds, `black` is for print. Never
// stretch, recolor or add effects (docs/DESIGN.md §0).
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
      viewBox="145 67 262 247"
      aria-hidden="true"
      className={cn("h-8 w-auto shrink-0", className)}
    >
      {SIDES.map((side) => (
        <polygon
          key={side.points}
          points={side.points}
          strokeWidth={2}
          strokeLinejoin="round"
          className={cn(faces[side.face], faces.line)}
        />
      ))}
      <polygon
        points={TOP}
        strokeWidth={2}
        strokeLinejoin="round"
        className={cn(faces.top, faces.line)}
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
      <span className="text-lg leading-none font-bold tracking-tight whitespace-nowrap">
        Pinnacle Express
      </span>
    </span>
  );
}
