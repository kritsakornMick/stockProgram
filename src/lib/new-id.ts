// A random UUID in the browser. crypto.randomUUID() exists only on https pages; on an office network
// the system may run on plain http, where getRandomValues() is still there.
export function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] as number) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] as number) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  return [4, 2, 2, 2, 6]
    .map((length) => hex.splice(0, length).join(""))
    .join("-");
}
