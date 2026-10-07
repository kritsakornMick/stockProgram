// Report date ranges. Business days are Asia/Bangkok (docs/STANDARDS.md §5.10). Bangkok has no
// daylight saving time: it is always UTC+7.

export const BANGKOK_OFFSET_HOURS = 7;

export type ReportPreset =
  "this-week" | "last-week" | "this-month" | "last-month" | "last-24h";

export const PRESET_LABELS: Record<ReportPreset, string> = {
  "this-week": "สัปดาห์นี้",
  "last-week": "สัปดาห์ที่แล้ว",
  "this-month": "เดือนนี้",
  "last-month": "เดือนที่แล้ว",
  "last-24h": "24 ชม. ล่าสุด",
};

export const PRESETS = Object.keys(PRESET_LABELS) as ReportPreset[];

type Ymd = { year: number; month: number; day: number };

function pad(value: number, length = 2): string {
  return String(value).padStart(length, "0");
}

export function formatYmd({ year, month, day }: Ymd): string {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

export function parseYmd(value: string): Ymd | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  ];
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

// The calendar date in Bangkok at the given instant.
export function bangkokYmd(instant: Date): Ymd {
  const shifted = new Date(
    instant.getTime() + BANGKOK_OFFSET_HOURS * 3_600_000,
  );
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

export function bangkokDateString(instant: Date = new Date()): string {
  return formatYmd(bangkokYmd(instant));
}

function addDays(ymd: Ymd, days: number): Ymd {
  const date = new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day + days));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

// 0 = Monday ... 6 = Sunday (the reporting week starts on Monday).
function weekdayIndex(ymd: Ymd): number {
  const day = new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day)).getUTCDay();
  return (day + 6) % 7;
}

export type DateRange = { from: string; to: string };

// "This week" and "this month" run up to today. Last week is Monday to Sunday and last month is
// the whole calendar month. "Last 24 hours" is yesterday and today in Bangkok (reports are cut by
// day), so a delivery report can be pulled the next morning.
export function resolvePreset(
  preset: ReportPreset,
  now: Date = new Date(),
): DateRange {
  const today = bangkokYmd(now);
  switch (preset) {
    case "this-week": {
      const monday = addDays(today, -weekdayIndex(today));
      return { from: formatYmd(monday), to: formatYmd(today) };
    }
    case "last-week": {
      const monday = addDays(today, -weekdayIndex(today) - 7);
      return { from: formatYmd(monday), to: formatYmd(addDays(monday, 6)) };
    }
    case "this-month":
      return {
        from: formatYmd({ ...today, day: 1 }),
        to: formatYmd(today),
      };
    case "last-month": {
      const firstOfThis = { ...today, day: 1 };
      const lastOfPrevious = addDays(firstOfThis, -1);
      return {
        from: formatYmd({ ...lastOfPrevious, day: 1 }),
        to: formatYmd(lastOfPrevious),
      };
    }
    case "last-24h": {
      const yesterday = bangkokYmd(new Date(now.getTime() - 24 * 3_600_000));
      return { from: formatYmd(yesterday), to: formatYmd(today) };
    }
  }
}

// The UTC instants that bound a Bangkok date range: [start, end). The database does the same
// conversion; this exists for tests and for display.
export function dateRangeToUtcBounds(
  from: string,
  to: string,
): { start: Date; end: Date } | null {
  const first = parseYmd(from);
  const last = parseYmd(to);
  if (!first || !last) return null;
  const midnight = (ymd: Ymd) =>
    Date.UTC(ymd.year, ymd.month - 1, ymd.day) -
    BANGKOK_OFFSET_HOURS * 3_600_000;
  return {
    start: new Date(midnight(first)),
    end: new Date(midnight(addDays(last, 1))),
  };
}

export function daysBetween(from: string, to: string): number | null {
  const first = parseYmd(from);
  const last = parseYmd(to);
  if (!first || !last) return null;
  return Math.round(
    (Date.UTC(last.year, last.month - 1, last.day) -
      Date.UTC(first.year, first.month - 1, first.day)) /
      86_400_000,
  );
}
