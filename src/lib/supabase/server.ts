import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { connection } from "next/server";

import { publicEnv } from "@/lib/env";
import type { Database } from "@/types/database";

// Server client bound to the current user's cookies, so RLS applies as that user.
// Create a new client per request; never share one between requests.
export async function createClient() {
  // Everything that talks to Supabase on behalf of a user happens at request time. Without this,
  // Cache Components tries to run the auth code (which reads Date.now()) while prerendering the
  // App Shell and reports "unstable value while prerendering".
  await connection();
  const cookieStore = await cookies();

  return createServerClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            for (const { name, value, options } of cookiesToSet) {
              cookieStore.set(name, value, options);
            }
          } catch {
            // Server Components cannot set cookies. This is safe to ignore because
            // src/proxy.ts refreshes the session cookies on every request.
          }
        },
      },
    },
  );
}
