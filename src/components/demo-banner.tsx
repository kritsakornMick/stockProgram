import { EyeIcon, PencilIcon } from "lucide-react";

// A slim bar shown on every staff and portal page while the signed-in user is a demo account
// (profiles.is_demo). Read-only (app_settings demo_can_edit off): the database refuses the writes
// and this tells the visitor why. Editable: it reminds the visitor that the account is shared.
export function DemoBanner({ readOnly }: { readOnly: boolean }) {
  const Icon = readOnly ? EyeIcon : PencilIcon;
  return (
    <div
      role="status"
      data-testid="demo-banner"
      data-read-only={readOnly ? "true" : "false"}
      className="flex items-center justify-center gap-2 bg-warning px-4 py-1.5 text-center text-base font-semibold text-warning-foreground"
    >
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      {readOnly
        ? "โหมดตัวอย่าง: ดูได้อย่างเดียว"
        : "โหมดตัวอย่าง: ลองแก้ไขได้ ข้อมูลเป็นข้อมูลสมมติที่ใช้ร่วมกับผู้ชมคนอื่น"}
    </div>
  );
}
