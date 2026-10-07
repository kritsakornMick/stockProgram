// Safety guard for every script that writes to a database (docs/STANDARDS.md §2).
// It refuses to run unless the environment clearly points at the dev Supabase project.

type EnvSource = Record<string, string | undefined>;

export type GuardResult = { ok: true } | { ok: false; reason: string };

// Supabase project refs are 20 lowercase letters/digits. Requiring this shape stops
// a short or blank ref from trivially "matching" any URL.
const PROJECT_REF_PATTERN = /^[a-z0-9]{20}$/;

export function isDevEnvironment(env: EnvSource): GuardResult {
  if (env.APP_ENV !== "development") {
    return { ok: false, reason: "APP_ENV must be 'development'" };
  }

  const ref = env.SUPABASE_DEV_PROJECT_REF?.trim() ?? "";
  if (!PROJECT_REF_PATTERN.test(ref)) {
    return {
      ok: false,
      reason:
        "SUPABASE_DEV_PROJECT_REF is missing or is not a valid project ref",
    };
  }

  if (!env.NEXT_PUBLIC_SUPABASE_URL?.includes(ref)) {
    return {
      ok: false,
      reason: "NEXT_PUBLIC_SUPABASE_URL does not point at the dev project",
    };
  }

  if (!env.SUPABASE_DB_URL?.includes(ref)) {
    return {
      ok: false,
      reason: "SUPABASE_DB_URL does not point at the dev project",
    };
  }

  return { ok: true };
}

export function assertDevEnvironment(env: EnvSource = process.env): void {
  const result = isDevEnvironment(env);
  if (!result.ok) {
    // Only the reason is printed, never any env value.
    console.error(`Safety guard: refusing to run. ${result.reason}.`);
    process.exit(1);
  }
}
