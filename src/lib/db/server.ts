import "server-only";

// Server-side database access for feature code: a client bound to the signed-in user (RLS
// applies) and the secret-key client for the few allowed jobs (STANDARDS §6). Features import
// these instead of reaching into src/lib/supabase directly, so a move to plain PostgreSQL
// changes this file and not the features (docs/portability.md, section 3.4).
export { createClient as createUserDb } from "@/lib/supabase/server";
export { createAdminClient as createAdminDb } from "@/lib/supabase/admin";
