import { EyeIcon } from "lucide-react";

// A slim bar shown on every staff and portal page while the signed-in user is a read-only demo
// account (profiles.is_demo). The database refuses the writes; this tells the visitor why.
export function DemoBanner() {
  return (
    <div
      role="status"
      data-testid="demo-banner"
      className="flex items-center justify-center gap-2 bg-warning px-4 py-1.5 text-center text-base font-semibold text-warning-foreground"
    >
      <EyeIcon className="size-4 shrink-0" aria-hidden="true" />
      โหมดตัวอย่าง: ดูได้อย่างเดียว
    </div>
  );
}
