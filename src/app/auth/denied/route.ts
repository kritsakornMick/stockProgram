import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";

// A signed-in user without an active profile has no access. Their session is ended here and
// they land on the login page with an explanation. (A route handler can write cookies;
// a Server Component cannot.)
export async function GET() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login?error=no-access");
}
