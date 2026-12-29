// Moments are shown in Thai, in Bangkok time. An expiry date is a calendar date (YYYY-MM-DD) and is shown
// DD/MM/YYYY in the Christian era, the way it is printed on the packaging.

const dateTimeFormat = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok",
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatDateTime(iso: string): string {
  return dateTimeFormat.format(new Date(iso));
}

export function formatDateCe(ymd: string | null): string {
  return ymd ? ymd.split("-").reverse().join("/") : "-";
}
