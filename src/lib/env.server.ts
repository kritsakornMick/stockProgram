import "server-only";

import { parseEnv, serverEnvSchema } from "@/lib/env";

// Server-only secrets. SUPABASE_DB_URL and SUPABASE_DEV_PROJECT_REF are deliberately
// absent: only scripts need them (validated by scripts/lib/guard.ts), so the running
// app never receives a direct database connection string.
export const serverEnv = parseEnv(
  serverEnvSchema,
  {
    APP_ENV: process.env.APP_ENV,
    SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
    TRACKING_IP_HMAC_SECRET: process.env.TRACKING_IP_HMAC_SECRET,
  },
  "server",
);
