import { formatPieces, splitPieces, type PackSizes } from "@/lib/units";
import { cn } from "@/lib/utils";

// A number of pieces. When it is shown in cartons or packs, the total in pieces is underneath.
export function Pieces({
  qty,
  sizes,
  signed = false,
  className,
}: {
  qty: number;
  sizes: PackSizes;
  signed?: boolean;
  className?: string;
}) {
  const sign = signed && qty > 0 ? "+" : "";
  const split = splitPieces(qty, sizes);
  return (
    <span
      className={cn(
        "inline-flex flex-col tabular-nums",
        signed && qty > 0 && "text-success",
        signed && qty < 0 && "text-danger",
        className,
      )}
    >
      <span className="font-semibold whitespace-nowrap">
        {sign}
        {formatPieces(qty, sizes)}
      </span>
      {split.carton > 0 || split.pack > 0 ? (
        <span className="text-[13px] whitespace-nowrap text-muted-foreground">
          = {sign}
          {qty.toLocaleString("th-TH")} ชิ้น
        </span>
      ) : null}
    </span>
  );
}
