import { z } from "zod";

// Environment validation (docs/STANDARDS.md §2). This file holds only public values
// and is safe to import from client components. Server-only values live in env.server.ts.

// Empty strings (e.g. an unfilled line in .env.local) count as missing.
const required = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema);

const requiredString = () =>
  required(z.string({ error: "is required" }).trim().min(1));
const requiredUrl = () =>
  required(z.url({ error: "is required and must be a valid URL" }));

export const publicEnvSchema = z.object({
  NEXT_PUBLIC_APP_URL: requiredUrl(),
  NEXT_PUBLIC_SUPABASE_URL: requiredUrl(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: requiredString(),
});

// An optional value: unset or empty counts as missing, and anything set must not be blank.
const optionalString = () =>
  z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().trim().min(1).optional(),
  );

export const serverEnvSchema = z.object({
  APP_ENV: required(
    z.enum(["development", "production"], {
      error: "must be 'development' or 'production'",
    }),
  ),
  SUPABASE_SECRET_KEY: requiredString(),
  // Keys the hash of visitor addresses on the public tracking page (Phase 4).
  TRACKING_IP_HMAC_SECRET: required(
    z
      .string({ error: "is required" })
      .regex(/^[0-9a-fA-F]{64}$/, "must be 64 hex characters"),
  ),
  // Cloudflare R2, the private bucket of product photos. All four, or none: without them the photo
  // controls are hidden and a placeholder is shown (src/lib/r2.ts).
  R2_ACCOUNT_ID: optionalString(),
  R2_ACCESS_KEY_ID: optionalString(),
  R2_SECRET_ACCESS_KEY: optionalString(),
  R2_BUCKET: optionalString(),
  // Bearer token of the carrier polling route (POST /api/carriers/poll, called by a scheduler).
  // Unset = the route answers 404. At least 24 characters, e.g. 32 random bytes in hex.
  CRON_SECRET: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().trim().min(24).optional(),
  ),
  // The one-click, read-only demo sign-in (src/features/auth/demo-login.ts). Only the exact value
  // "true" turns it on; anything else, or unset, keeps it off. Kept as the raw string on purpose.
  DEMO_LOGIN_ENABLED: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().optional(),
  ),
});

// Parses `source` and throws a message that names the bad variables but never their values.
export function parseEnv<T extends z.ZodType>(
  schema: T,
  source: Record<string, string | undefined>,
  label: string,
): z.infer<T> {
  const result = schema.safeParse(source);
  if (result.success) return result.data;

  const problems = result.error.issues
    .map((issue) => `  - ${issue.path.join(".") || "(root)"} ${issue.message}`)
    .join("\n");
  throw new Error(
    `Invalid ${label} environment variables. Check .env.local (see .env.example):\n${problems}`,
  );
}

// Each NEXT_PUBLIC_ variable is read with a literal `process.env.X` so Next.js can
// inline it into the browser bundle.
export const publicEnv = parseEnv(
  publicEnvSchema,
  {
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  },
  "public",
);
