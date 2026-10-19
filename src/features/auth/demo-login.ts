import { z } from "zod";

import { homePathFor, type AppRole } from "@/lib/access";
import { actionError, type ActionError } from "@/lib/errors";

// One-click, read-only demo sign-in for the public presentation. The visitor never types or sends
// an email: the email comes ONLY from DEMO_ACCOUNTS below, chosen by a validated kind. The accounts
// are made by `npm run demo:users` and marked profiles.is_demo; the database refuses every write
// they try (supabase/migrations/20261019100001_demo_readonly.sql), so this module only has to
// make sure it can never open a session for any other account.

export const DEMO_ACCOUNTS = {
  staff: { email: "demo-staff@seed.example.com", role: "staff" },
  customer: { email: "demo-customer@seed.example.com", role: "customer" },
} as const satisfies Record<string, { email: string; role: AppRole }>;

export const demoKindSchema = z.enum(["staff", "customer"]);
export type DemoKind = z.infer<typeof demoKindSchema>;

// Only the exact value "true" switches the demo sign-in on (anything else, even "TRUE" or "1",
// keeps it off).
export function isDemoLoginEnabled(value: string | undefined): boolean {
  return value === "true";
}

// What the server needs from Supabase, as small functions so the rules below are unit-tested
// without a network (tests/unit/demo-login.test.ts). src/features/auth/actions.ts wires them to
// the real clients.
export type DemoSignInDeps = {
  enabled: boolean;
  // Asks Supabase Auth (secret key) for a one-time sign-in token of this email. The token never
  // leaves the server.
  createToken: (
    email: string,
  ) => Promise<{ tokenHash: string; userId: string } | null>;
  // The profile of that auth user, read with the secret key before any session exists.
  readProfile: (
    userId: string,
  ) => Promise<{ role: AppRole; isActive: boolean; isDemo: boolean } | null>;
  // Redeems the token with the cookie-based client, which sets the session cookies.
  redeemToken: (tokenHash: string) => Promise<boolean>;
};

export type DemoSignInResult =
  { ok: true; redirectTo: string } | { ok: false; error: ActionError };

export async function signInAsDemo(
  kind: unknown,
  deps: DemoSignInDeps,
): Promise<DemoSignInResult> {
  if (!deps.enabled) return { ok: false, error: actionError("FORBIDDEN") };

  const parsed = demoKindSchema.safeParse(kind);
  if (!parsed.success) {
    return { ok: false, error: actionError("VALIDATION_FAILED") };
  }
  const account = DEMO_ACCOUNTS[parsed.data];

  const token = await deps.createToken(account.email);
  if (!token) return { ok: false, error: actionError("UNKNOWN") };

  // The passwordless path may only ever open a demo account. If the fixed email belongs to
  // anything else (not marked demo, wrong role, inactive), no session is created.
  const profile = await deps.readProfile(token.userId);
  if (
    !profile ||
    !profile.isDemo ||
    !profile.isActive ||
    profile.role !== account.role
  ) {
    return { ok: false, error: actionError("FORBIDDEN") };
  }

  if (!(await deps.redeemToken(token.tokenHash))) {
    return { ok: false, error: actionError("UNKNOWN") };
  }
  return { ok: true, redirectTo: homePathFor(account.role) };
}
