// The "what changed" view of the audit log (Phase 5). An audit row holds the whole row before and
// after a change; this lists the keys and marks the ones that differ. Pure functions, unit-tested.

export type AuditValue = unknown;

export type DiffEntry = {
  key: string;
  before: string | null;
  after: string | null;
  changed: boolean;
};

const MAX_VALUE_LENGTH = 200;

// A value as short readable text. Objects and lists are JSON; long text is cut. null is "no value".
export function describeValue(value: AuditValue): string | null {
  if (value === null || value === undefined) return null;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (text === undefined) return null;
  return text.length > MAX_VALUE_LENGTH
    ? `${text.slice(0, MAX_VALUE_LENGTH)}…`
    : text;
}

function asRecord(value: AuditValue): Record<string, AuditValue> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, AuditValue>)
    : null;
}

// Two values are equal when their JSON is equal (the database stores both as jsonb).
function sameValue(a: AuditValue, b: AuditValue): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

// The keys of a change, in alphabetical order. For an INSERT only `after` is given and every key is
// "changed"; for a DELETE only `before`; for an UPDATE a key is changed when its value differs.
export function diffAudit(before: AuditValue, after: AuditValue): DiffEntry[] {
  const left = asRecord(before);
  const right = asRecord(after);
  const keys = [
    ...new Set([...Object.keys(left ?? {}), ...Object.keys(right ?? {})]),
  ].sort();
  return keys.map((key) => {
    const hadBefore = left !== null && key in left;
    const hadAfter = right !== null && key in right;
    const changed =
      left === null || right === null
        ? true
        : !(hadBefore && hadAfter && sameValue(left[key], right[key]));
    return {
      key,
      before: hadBefore ? describeValue(left?.[key]) : null,
      after: hadAfter ? describeValue(right?.[key]) : null,
      changed,
    };
  });
}

export function changedKeys(before: AuditValue, after: AuditValue): string[] {
  return diffAudit(before, after)
    .filter((entry) => entry.changed)
    .map((entry) => entry.key);
}
