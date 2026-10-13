import "./lib/load-env";

import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

import { connectDb } from "./lib/db";
import { assertDevEnvironment } from "./lib/guard";

// Promotes an EXISTING Supabase Auth user (created in the dashboard: Authentication > Users >
// Add user) to the first admin. Usage: npm run bootstrap:admin -- you@example.com
//
// Guarded: it runs only against the dev project, and it refuses when any admin already exists,
// so it can never be used to grant admin rights later. The admin is not forced to change the
// password (the owner chose a strong one in the dashboard) and enrols MFA at login only while the switch admin_mfa_required is on.

assertDevEnvironment();

const emailArg = process.argv[2];
const email = z.email().safeParse(emailArg?.trim().toLowerCase());
if (!email.success) {
  console.error(
    "Usage: npm run bootstrap:admin -- <email of an existing user>",
  );
  process.exit(1);
}

async function main() {
  const db = await connectDb();
  try {
    const { rows: admins } = await db.query<{ count: string }>(
      "select count(*) from public.profiles where role = 'admin'",
    );
    if (Number(admins[0]?.count ?? 0) > 0) {
      console.error(
        "Refused: an admin already exists. Create further admins from /admin/users.",
      );
      process.exit(1);
    }

    const { rows: users } = await db.query<{ id: string }>(
      "select id from auth.users where lower(email) = $1",
      [email.data],
    );
    const user = users[0];
    if (!user) {
      console.error(
        "No user with that email. Create it first in the Supabase dashboard (Authentication > Users > Add user, tick Auto Confirm).",
      );
      process.exit(1);
    }

    // Setting app_metadata makes the database trigger create the profile.
    const admin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      process.env.SUPABASE_SECRET_KEY ?? "",
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const { error } = await admin.auth.admin.updateUserById(user.id, {
      app_metadata: { role: "admin", full_name: "ผู้ดูแลระบบ" },
    });
    if (error) {
      console.error("Could not update the user's app metadata.");
      process.exit(1);
    }

    // Make sure the profile is an active admin even if a profile existed before.
    await db.query(
      `insert into public.profiles (id, role, full_name, must_change_password)
       values ($1, 'admin', 'ผู้ดูแลระบบ', false)
       on conflict (id) do update
         set role = 'admin', customer_id = null, is_active = true, must_change_password = false`,
      [user.id],
    );

    console.log(
      `Done: ${email.data} is now an admin. Log in at /login (MFA is needed only while admin_mfa_required is on).`,
    );
  } finally {
    await db.end();
  }
}

main().catch((error: unknown) => {
  console.error(
    `bootstrap:admin failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
