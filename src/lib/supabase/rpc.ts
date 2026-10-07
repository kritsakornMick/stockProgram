import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database";

type Functions = Database["public"]["Functions"];

// Generated argument types cannot say that an SQL parameter accepts null, so every required
// argument is typed as non-null. The stock RPCs take many optional values (lot, uom, note ...) as
// null, so this wrapper accepts null for any argument while keeping the argument names checked.
export type RpcArgs<Name extends keyof Functions> = {
  [Key in keyof Functions[Name]["Args"]]: Functions[Name]["Args"][Key] | null;
};

// Arguments that the database function defaults (optional in the generated type) may be left out.
export type RpcInput<Name extends keyof Functions> = Partial<RpcArgs<Name>> &
  Pick<
    RpcArgs<Name>,
    {
      [
        Key in keyof Functions[Name]["Args"]
      ]-?: undefined extends Functions[Name]["Args"][Key] ? never : Key;
    }[keyof Functions[Name]["Args"]]
  >;

export type RpcError = { message: string; details?: string; code?: string };

// Calls an RPC with nullable arguments. Returns the same { data, error } pair as supabase-js.
export async function rpc<Name extends keyof Functions>(
  client: SupabaseClient<Database>,
  name: Name,
  args: RpcInput<Name>,
): Promise<{
  data: Functions[Name]["Returns"] | null;
  error: RpcError | null;
}> {
  const { data, error } = await client.rpc(name, args as never);
  return {
    data: (data as Functions[Name]["Returns"] | null) ?? null,
    error,
  };
}
