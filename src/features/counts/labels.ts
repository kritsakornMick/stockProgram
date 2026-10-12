import type { CountScope, CountStatus } from "@/features/counts/types";

function ids(list: unknown): string[] {
  return Array.isArray(list)
    ? list.filter((item): item is string => typeof item === "string")
    : [];
}

// Reads the scope jsonb of a count. Anything unexpected reads as the whole warehouse.
export function parseScope(value: unknown): CountScope {
  if (typeof value === "object" && value !== null) {
    const scope = value as {
      type?: unknown;
      location_ids?: unknown;
      product_ids?: unknown;
    };
    if (scope.type === "locations") {
      return { type: "locations", locationIds: ids(scope.location_ids) };
    }
    if (scope.type === "products") {
      return { type: "products", productIds: ids(scope.product_ids) };
    }
  }
  return { type: "all" };
}

export function scopeLabel(scope: CountScope): string {
  switch (scope.type) {
    case "all":
      return "ทั้งคลัง";
    case "locations":
      return `เฉพาะตำแหน่ง (${scope.locationIds.length.toLocaleString("th-TH")} ตำแหน่ง)`;
    case "products":
      return `เฉพาะสินค้า (${scope.productIds.length.toLocaleString("th-TH")} รายการ)`;
  }
}

export const COUNT_STATUSES: readonly CountStatus[] = [
  "open",
  "submitted",
  "approved",
  "cancelled",
];

export function isCountStatus(value: string): value is CountStatus {
  return (COUNT_STATUSES as readonly string[]).includes(value);
}

export const COUNT_STATUS_OPTIONS = [
  ["", "ทั้งหมด"],
  ["open", "กำลังนับ"],
  ["submitted", "รออนุมัติ"],
  ["approved", "อนุมัติแล้ว"],
  ["cancelled", "ยกเลิก"],
] as const;
