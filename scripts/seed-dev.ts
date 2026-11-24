import "./lib/load-env";

import { randomBytes } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import * as OTPAuth from "otpauth";
import type pg from "pg";

import { connectDb } from "./lib/db";
import { withAppSettings } from "./lib/app-settings";
import { readTestEnv, writeTestEnv } from "./lib/env-file";
import { assertDevEnvironment } from "./lib/guard";
import { seedDemoDocuments } from "./lib/seed-demo";
import { seedDemoOrders } from "./lib/seed-orders";

// Seeds the dev database (docs/prompts/phase-1): customers, a warehouse with locations, demo
// products and four test users. Safe to run again: nothing is duplicated. User passwords and the
// admin's TOTP secret are written only to .env.test.local and are never printed.
//
// All names below are fictional. Material codes are made up and carry no real meaning.

assertDevEnvironment();

type SeedProduct = {
  sku: string;
  name: string;
  barcode?: string;
  reorderPoint?: number;
  trackLots?: boolean;
  trackExpiry?: boolean;
  caseQty?: number;
  sellingPrice?: number;
  lots?: { lotNo: string; expiry: string }[];
};

const SHOP_A: SeedProduct[] = [
  { sku: "A-001", name: "แก้วน้ำสแตนเลส 500 มล. (ตัวอย่าง)", reorderPoint: 10 },
  { sku: "A-002", name: "กระเป๋าผ้าแคนวาส (ตัวอย่าง)" },
  {
    sku: "A-003",
    name: "ครีมกันแดด SPF50 30 มล. (ตัวอย่าง)",
    trackLots: true,
    trackExpiry: true,
    lots: [
      { lotNo: "A3-2026-01", expiry: "2027-06-30" },
      { lotNo: "A3-2026-02", expiry: "2027-09-30" },
    ],
  },
  {
    sku: "A-004",
    name: "สมุดโน้ตปกแข็ง A5 (ตัวอย่าง)",
    trackLots: true,
    lots: [{ lotNo: "A4-LOT-1", expiry: "2099-12-31" }],
  },
  { sku: "A-005", name: "ปากกาลูกลื่น 0.5 มม. แพ็ก 12 (ตัวอย่าง)" },
];

const SHOP_B: SeedProduct[] = [
  {
    sku: "B-001",
    name: "ชาเขียวบรรจุกล่อง 20 ซอง (ตัวอย่าง)",
    trackLots: true,
    trackExpiry: true,
    lots: [{ lotNo: "B1-2026-05", expiry: "2027-03-31" }],
  },
  { sku: "B-002", name: "กาแฟสำเร็จรูป 3 อิน 1 (ตัวอย่าง)" },
  {
    sku: "B-003",
    name: "ขนมปังกรอบรสเนย (ตัวอย่าง)",
    trackLots: true,
    lots: [{ lotNo: "B3-LOT-9", expiry: "2099-12-31" }],
  },
  { sku: "B-004", name: "น้ำผึ้งแท้ 250 กรัม (ตัวอย่าง)" },
  { sku: "B-005", name: "ซอสพริกขวดแก้ว (ตัวอย่าง)" },
];

// BRAND-DEMO: lots + expiry on and serial off by the customer defaults (flags are not set here).
// sellingPrice is fictional THB per EA (25 to 690), so the sales figures of the demo are not zero.
// Serial numbers are off system-wide (owner decision 2026-10-13): no seeded product tracks them,
// and this script never changes the feature switches.
const BRAND: SeedProduct[] = [
  {
    sku: "90010001",
    name: "อาหารแมวชนิดเม็ด สูตรแซลมอน 400 ก. (ตัวอย่าง)",
    caseQty: 24,
    sellingPrice: 35,
    barcode: "8850000900011",
  },
  {
    sku: "90010002",
    name: "อาหารแมวชนิดเม็ด สูตรไก่ 1.2 กก. (ตัวอย่าง)",
    caseQty: 12,
    sellingPrice: 95,
  },
  {
    sku: "90010003",
    name: "อาหารแมวชนิดเม็ด สูตรปลาทะเล 3 กก. (ตัวอย่าง)",
    caseQty: 6,
    sellingPrice: 180,
  },
  {
    sku: "90020001",
    name: "อาหารแมวชนิดเปียก สูตรทูน่า 70 ก. (ตัวอย่าง)",
    caseQty: 48,
    sellingPrice: 25,
  },
  {
    sku: "90020002",
    name: "อาหารแมวชนิดเปียก สูตรไก่ในเยลลี่ 85 ก. (ตัวอย่าง)",
    caseQty: 48,
    sellingPrice: 29,
  },
  {
    sku: "90020003",
    name: "อาหารแมวชนิดเปียก สูตรปลาแมกเคอเรล 85 ก. (ตัวอย่าง)",
    caseQty: 36,
    sellingPrice: 32,
  },
  {
    sku: "90030001",
    name: "ขนมแมวเลีย รสทูน่า แพ็ก 4 ซอง (ตัวอย่าง)",
    caseQty: 24,
    sellingPrice: 55,
  },
  {
    sku: "90030002",
    name: "ขนมแมวชนิดกรอบ รสชีส 60 ก. (ตัวอย่าง)",
    caseQty: 30,
    sellingPrice: 45,
  },
  {
    sku: "90040001",
    name: "อาหารสุนัขชนิดเม็ด สูตรเนื้อวัว 1.5 กก. (ตัวอย่าง)",
    caseQty: 12,
    sellingPrice: 240,
  },
  {
    sku: "90040002",
    name: "อาหารสุนัขชนิดเม็ด สูตรไก่และข้าว 8 กก. (ตัวอย่าง)",
    caseQty: 4,
    sellingPrice: 690,
  },
  {
    sku: "90050001",
    name: "อาหารเสริมบำรุงข้อสุนัข 60 เม็ด (ตัวอย่าง)",
    caseQty: 24,
    sellingPrice: 350,
  },
  {
    sku: "90050002",
    name: "อาหารเสริมบำรุงขนแมว 60 เม็ด (ตัวอย่าง)",
    caseQty: 24,
    sellingPrice: 420,
  },
];

const BRAND_LOT = { lotNo: "SMP-2026-10", expiry: "2027-10-31" };

async function seedCatalog(db: pg.Client) {
  const ids: Record<string, string> = {};
  for (const customer of [
    {
      code: "SHOP-A",
      name: "ร้านตัวอย่าง เอ (ข้อมูลตัวอย่าง)",
      lots: false,
      expiry: false,
      serial: null,
    },
    {
      code: "SHOP-B",
      name: "ร้านตัวอย่าง บี (ข้อมูลตัวอย่าง)",
      lots: false,
      expiry: false,
      serial: null,
    },
    {
      code: "BRAND-DEMO",
      name: "แบรนด์อาหารสัตว์ (ข้อมูลตัวอย่าง)",
      lots: true,
      expiry: true,
      serial: false,
    },
  ]) {
    const { rows } = await db.query<{ id: string }>(
      `insert into public.customers (code, name, default_track_lots, default_track_expiry, default_track_serial)
       values ($1, $2, $3, $4, $5)
       on conflict (code) do update set name = excluded.name
       returning id`,
      [
        customer.code,
        customer.name,
        customer.lots,
        customer.expiry,
        customer.serial,
      ],
    );
    ids[customer.code] = (rows[0] as { id: string }).id;
  }

  const { rows: wh } = await db.query<{ id: string }>(
    `insert into public.warehouses (code, name) values ('WH1', 'คลังหลัก (ข้อมูลตัวอย่าง)')
     on conflict (code) do update set name = excluded.name returning id`,
  );
  const warehouseId = (wh[0] as { id: string }).id;
  for (const code of [
    "A-01-01",
    "A-01-02",
    "A-01-03",
    "A-02-01",
    "A-02-02",
    "A-02-03",
  ]) {
    await db.query(
      `insert into public.locations (warehouse_id, code) values ($1, $2) on conflict (warehouse_id, code) do nothing`,
      [warehouseId, code],
    );
  }

  async function insertProducts(
    customerId: string,
    products: SeedProduct[],
    explicitFlags: boolean,
  ) {
    for (const product of products) {
      // BRAND-DEMO leaves the flags null so the customer defaults decide; the shops are explicit
      // for lots/expiry and follow the app setting for serial.
      const lots = explicitFlags ? (product.trackLots ?? false) : null;
      const expiry = explicitFlags ? (product.trackExpiry ?? false) : null;
      // An existing product is only renamed (and priced when it has no price yet): inserting it again would trip the barcode check
      // (the product would find its own barcode already taken).
      const existing = await db.query<{ id: string }>(
        `update public.products set name = $3, selling_price = coalesce(selling_price, $4)
          where customer_id = $1 and sku = $2 returning id`,
        [customerId, product.sku, product.name, product.sellingPrice ?? null],
      );
      const { rows } =
        existing.rows.length > 0
          ? existing
          : await db.query<{ id: string }>(
              `insert into public.products (customer_id, sku, name, barcode, reorder_point, track_lots, track_expiry, selling_price)
             values ($1, $2, $3, $4, $5, $6, $7, $8)
             returning id`,
              [
                customerId,
                product.sku,
                product.name,
                product.barcode ?? null,
                product.reorderPoint ?? 0,
                lots,
                expiry,
                product.sellingPrice ?? null,
              ],
            );
      const productId = (rows[0] as { id: string }).id;

      const lotList = product.lots ?? (explicitFlags ? [] : [BRAND_LOT]);
      for (const lot of lotList) {
        await db.query(
          `insert into public.lots (product_id, lot_no, expiry_date) values ($1, $2, $3)
           on conflict (product_id, lot_no) do nothing`,
          [productId, lot.lotNo, lot.expiry],
        );
      }
      if (product.caseQty) {
        await db.query(
          `insert into public.product_uoms (product_id, uom, label, qty_per_unit) values ($1, 'CS', 'ลัง', $2)
           on conflict (product_id, uom) do nothing`,
          [productId, product.caseQty],
        );
      }
    }
  }

  await insertProducts(ids["SHOP-A"] as string, SHOP_A, true);
  await insertProducts(ids["SHOP-B"] as string, SHOP_B, true);
  await insertProducts(ids["BRAND-DEMO"] as string, BRAND, false);
  return ids;
}

type SeedUser = {
  key: "ADMIN" | "STAFF" | "CUSTOMER_A" | "CUSTOMER_B" | "CUSTOMER_BRAND";
  email: string;
  role: "admin" | "staff" | "customer";
  customerCode?: string;
  fullName: string;
};

const USERS: SeedUser[] = [
  {
    key: "ADMIN",
    email: "admin@seed.example.com",
    role: "admin",
    fullName: "ผู้ดูแลตัวอย่าง",
  },
  {
    key: "STAFF",
    email: "staff@seed.example.com",
    role: "staff",
    fullName: "พนักงานตัวอย่าง",
  },
  {
    key: "CUSTOMER_A",
    email: "customer-a@seed.example.com",
    role: "customer",
    customerCode: "SHOP-A",
    fullName: "ลูกค้า เอ",
  },
  {
    key: "CUSTOMER_B",
    email: "customer-b@seed.example.com",
    role: "customer",
    customerCode: "SHOP-B",
    fullName: "ลูกค้า บี",
  },
  {
    key: "CUSTOMER_BRAND",
    email: "brand@seed.example.com",
    role: "customer",
    customerCode: "BRAND-DEMO",
    fullName: "เจ้าของสินค้าตัวอย่าง",
  },
];

function randomPassword(): string {
  return randomBytes(18).toString("base64url");
}

async function canSignIn(
  url: string,
  anonKey: string,
  email: string,
  password: string,
): Promise<boolean> {
  const client = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  return !error;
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

async function seedUsers(db: pg.Client, customerIds: Record<string, string>) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
  const secret = process.env.SUPABASE_SECRET_KEY ?? "";
  const admin = createClient(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const env = readTestEnv();

  for (const user of USERS) {
    const appMetadata = {
      role: user.role,
      full_name: user.fullName,
      ...(user.customerCode
        ? { customer_id: customerIds[user.customerCode] }
        : {}),
    };
    const passwordKey = `E2E_${user.key}_PASSWORD`;
    const existingId = await findUserId(admin, user.email);
    let password = env[passwordKey] ?? "";

    if (!existingId) {
      password = randomPassword();
      const { error } = await admin.auth.admin.createUser({
        email: user.email,
        password,
        email_confirm: true,
        app_metadata: appMetadata,
      });
      if (error)
        throw new Error(`createUser failed for ${user.key}: ${error.message}`);
    } else if (
      !password ||
      !(await canSignIn(url, anonKey, user.email, password))
    ) {
      password = randomPassword();
      const { error } = await admin.auth.admin.updateUserById(existingId, {
        password,
      });
      if (error)
        throw new Error(`updateUser failed for ${user.key}: ${error.message}`);
    }

    env[`E2E_${user.key}_EMAIL`] = user.email;
    env[passwordKey] = password;
  }

  // A seed customer user always belongs to its seed customer. A user that already exists is only
  // linked at creation, so after the database was wiped and the customers were made again the old
  // link could point to another customer (the portal tests then saw somebody else's stock). The
  // profile is the link the database policies use; the sign-in metadata is kept in step with it.
  for (const user of USERS) {
    if (!user.customerCode) continue;
    const customerId = customerIds[user.customerCode] as string;
    await db.query(
      `update public.profiles p set customer_id = $2
         from auth.users u
        where u.id = p.id and u.email = $1 and p.customer_id is distinct from $2`,
      [user.email, customerId],
    );
    const userId = await findUserId(admin, user.email);
    if (userId) {
      const { error } = await admin.auth.admin.updateUserById(userId, {
        app_metadata: { customer_id: customerId },
      });
      if (error)
        throw new Error(`updateUser failed for ${user.key}: ${error.message}`);
    }
  }

  // Seed users sign in directly: no forced password change, always active.
  await db.query(
    `update public.profiles p set must_change_password = false, is_active = true
       from auth.users u where u.id = p.id and u.email = any($1)`,
    [USERS.map((user) => user.email)],
  );

  await seedAdminTotp(admin, url, anonKey, env);
  writeTestEnv(env);
}

// Enrols a TOTP factor for the seed admin through the API and keeps its secret, so E2E tests can
// generate valid codes. Re-running keeps the existing factor when the stored secret still works.
async function seedAdminTotp(
  admin: SupabaseClient,
  url: string,
  anonKey: string,
  env: Record<string, string>,
) {
  const adminId = await findUserId(admin, "admin@seed.example.com");
  if (!adminId) throw new Error("seed admin missing");

  const { data: factorList } = await admin.auth.admin.mfa.listFactors({
    userId: adminId,
  });
  const verified = factorList?.factors.find(
    (factor) => factor.status === "verified",
  );
  if (verified && env.E2E_ADMIN_TOTP_SECRET) return;

  for (const factor of factorList?.factors ?? []) {
    await admin.auth.admin.mfa.deleteFactor({ userId: adminId, id: factor.id });
  }

  const client = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: signInError } = await client.auth.signInWithPassword({
    email: "admin@seed.example.com",
    password: env.E2E_ADMIN_PASSWORD as string,
  });
  if (signInError) throw new Error("seed admin sign-in failed");

  const { data: enrolled, error: enrollError } = await client.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: "seed",
  });
  if (enrollError || !enrolled) throw new Error("TOTP enrol failed");

  const totp = new OTPAuth.TOTP({
    secret: OTPAuth.Secret.fromBase32(enrolled.totp.secret),
    algorithm: "SHA1",
    digits: 6,
    period: 30,
  });
  const { error: verifyError } = await client.auth.mfa.challengeAndVerify({
    factorId: enrolled.id,
    code: totp.generate(),
  });
  if (verifyError) throw new Error("TOTP verify failed");
  env.E2E_ADMIN_TOTP_SECRET = enrolled.totp.secret;
}

// The demo documents are receipts by invoice with lots, so the seed needs those two switches on
// while it runs. The owner may have switched them off under /admin/settings: they are put back
// afterwards. The serial switches are never touched (serial numbers are off system-wide, owner
// decision 2026-10-13), so a seeded database has no serial product unless an admin turns them on.
const SEED_SWITCHES = {
  feature_lots: true,
  feature_invoice_receiving: true,
  // The demo data also has pack sizes (cases), orders, a stock count and a service invoice. These
  // five are off in the dev database (simple flow), so the seed switches them on while it runs.
  feature_orders: true,
  feature_counts: true,
  feature_billing: true,
  feature_pack_sizes: true,
  feature_advanced_tools: true,
};

async function main() {
  const db = await connectDb();
  try {
    await withAppSettings(db, SEED_SWITCHES, async () => {
      const customerIds = await seedCatalog(db);
      await seedUsers(db, customerIds);
      const created = await seedDemoDocuments(
        db,
        customerIds["BRAND-DEMO"] as string,
      );
      console.log(
        created
          ? "Demo receipts, issues and stock for BRAND-DEMO were created."
          : "Demo documents for BRAND-DEMO already exist (skipped).",
      );
      const orders = await seedDemoOrders(db);
      console.log(
        orders
          ? "Demo orders for BRAND-DEMO and SHOP-A were created (every status, one overdue, one returned)."
          : "Demo orders already exist (skipped).",
      );
    });
    console.log(
      "Seed finished. Test credentials were written to .env.test.local.",
    );
  } finally {
    await db.end();
  }
}

main().catch((error: unknown) => {
  console.error(
    `Seed failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
