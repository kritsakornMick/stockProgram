// The one door to database functions for feature code (docs/STANDARDS.md, "Proposed, not yet
// enforced"). Today it forwards to the Supabase client wrapper; on a plain PostgreSQL server only
// this file changes (docs/portability.md, section 3.4).
export { rpc } from "@/lib/supabase/rpc";
export type { RpcArgs, RpcError, RpcInput } from "@/lib/supabase/rpc";
