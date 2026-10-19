import "./lib/load-env";

import { randomBytes } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { connectDb } from "./lib/db";
import { assertDevEnvironment } from "./lib/guard";

// Creates (or repairs) the two read-only demo accounts of the public presentation and marks them
// profiles.is_demo. Safe to run again: nothing is duplicated.
//
// The accounts get a random password that is thrown away: the demo sign-in is passwordless (a
// server action asks Supabase Auth for a one-time token, see src/features/auth/demo-login.ts), so
// nobody ever needs the password and it is never printed or stored. A re-run sets a new random one.
// The database refuses every write these accounts try (migration 20261019100001_demo_readonly).

assertDevEnvironment();

const SEED_CUSTOMER_CODE = "BRAND-DEMO";

const DEMO_USERS = [
  {
    email: "demo-staff@seed.example.com",
    role: "staff",
    fullName: "พนักงานตัวอย่าง (ดูได้อย่างเดียว)",
    customerCode: null,
  },
  {
    email: "demo-customer@seed.example.com",
    role: "customer",
    fullName: "ลูกค้าตัวอย่าง (ดูได้อย่างเดียว)",
    customerCode: SEED_CUSTOMER_CODE,
  },
] as const;

function randomPassword(): string {
  return randomBytes(24).toString("base64url");
}

async function findUserId(
  admin: SupabaseClient,
  email: string,
): Promise<string | null> {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({
      page,
      perPage: 200,
    });
    if (error) throw new Error(`listUsers failed: ${error.message}`);
    const found = data.users.find((user) => user.email === email);
    if (found) return found.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const secret = process.env.SUPABASE_SECRET_KEY ?? "";
  const admin = createClient(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const db = await connectDb();
  try {
    const customer = await db.query<{ id: string }>(
      "select id from public.customers where code = $1",
      [SEED_CUSTOMER_CODE],
    );
    const customerId = customer.rows[0]?.id;
    if (!customerId) {
      throw new Error(
        `Customer ${SEED_CUSTOMER_CODE} not found: run \`npm run seed:dev\` first.`,
      );
    }

    for (const user of DEMO_USERS) {
      const appMetadata = {
        role: user.role,
        full_name: user.fullName,
        ...(user.customerCode ? { customer_id: customerId } : {}),
      };
      const existingId = await findUserId(admin, user.email);
      if (!existingId) {
        const { error } = await admin.auth.admin.createUser({
          email: user.email,
          password: randomPassword(),
          email_confirm: true,
          app_metadata: appMetadata,
        });
        if (error) {
          throw new Error(
            `createUser failed for ${user.role}: ${error.message}`,
          );
        }
      } else {
        // Keep an existing account in step: confirmed, right role and customer, a fresh random
        // password (the old one was never kept anywhere).
        const { error } = await admin.auth.admin.updateUserById(existingId, {
          password: randomPassword(),
          email_confirm: true,
          app_metadata: appMetadata,
        });
        if (error) {
          throw new Error(
            `updateUser failed for ${user.role}: ${error.message}`,
          );
        }
      }
      const userId = (await findUserId(admin, user.email)) as string;

      // The profile exists (the sign-up trigger made it). Mark it demo, active and ready to use
      // without the first-login password change. An existing profile is brought in step too.
      const updated = await db.query(
        `update public.profiles
            set is_demo = true, is_active = true, must_change_password = false,
                role = $2::public.app_role, customer_id = $3, full_name = $4
          where id = $1`,
        [
          userId,
          user.role,
          user.customerCode ? customerId : null,
          user.fullName,
        ],
      );
      if (updated.rowCount !== 1) {
        throw new Error(`No profile for the ${user.role} demo user.`);
      }
      console.log(`Demo ${user.role} account is ready: ${user.email}`);
    }
  } finally {
    await db.end();
  }
}

main().catch((error: unknown) => {
  console.error(
    `demo:users failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
