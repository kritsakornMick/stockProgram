// The database size meter (Phase 4 Task 0, portability pack). The free tier of the hosted
// database holds 500 MB; the meter warns from 70 % so there is time to clean up, upgrade or move.

export const DB_LIMIT_BYTES = 500 * 1024 * 1024;
export const DB_WARNING_PERCENT = 70;
export const DB_DANGER_PERCENT = 90;

export type DbSizeLevel = "ok" | "warning" | "danger";

export type DbSizeReading = {
  usedBytes: number;
  limitBytes: number;
  // Whole percent of the limit, rounded down and never below 0 (it can pass 100).
  percent: number;
  level: DbSizeLevel;
};

export function describeDbSize(
  usedBytes: number,
  limitBytes: number = DB_LIMIT_BYTES,
): DbSizeReading {
  const used = Math.max(0, usedBytes);
  const percent = Math.floor((used * 100) / limitBytes);
  const level: DbSizeLevel =
    percent >= DB_DANGER_PERCENT
      ? "danger"
      : percent >= DB_WARNING_PERCENT
        ? "warning"
        : "ok";
  return { usedBytes: used, limitBytes, percent, level };
}

// "123.4 MB" (one decimal, th-TH digits).
export function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toLocaleString("th-TH", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })} MB`;
}
