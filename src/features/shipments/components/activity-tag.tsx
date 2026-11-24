import { TagIcon } from "lucide-react";

import { cn } from "@/lib/utils";

// The activity / campaign of a shipment ("แจกงาน Pet Expo") as a small neutral tag. The name is a
// text of its own, so it can be found and read on its own.
export function ActivityTag({
  activity,
  className,
}: {
  activity: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-muted px-2 py-0.5 text-[13px] font-semibold text-charcoal",
        className,
      )}
      title={`กิจกรรม / แคมเปญ: ${activity}`}
    >
      <TagIcon className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="sr-only">กิจกรรม </span>
      <span className="min-w-0 break-words">{activity}</span>
    </span>
  );
}
