// Makes the first admin, or gives an admin who forgot the password a new one:
//   docker compose run --rm admin            (the user name is "admin")
//   docker compose run --rm admin somchai
// Prints a temporary password; the system asks for a new one at the first sign-in.
import pg from "pg";

import { hashPassword, temporaryPassword } from "./password.mjs";

const username = (process.argv[2] ?? "admin").trim().toLowerCase();
if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
  console.error(
    "ชื่อผู้ใช้ต้องเป็นภาษาอังกฤษตัวเล็ก ตัวเลข จุด หรือขีด ยาว 3-40 ตัว",
  );
  process.exit(1);
}

const password = temporaryPassword();
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const { rows } = await client.query(
    `insert into app_users (username, full_name, role, password_hash) values ($1, 'ผู้ดูแลระบบ', 'admin', $2)
     on conflict (username) do update
       set role = 'admin', is_active = true, password_hash = excluded.password_hash,
           must_change_password = true, failed_logins = 0, locked_until = null
     returning id`,
    [username, await hashPassword(password)],
  );
  await client.query("delete from sessions where user_id = $1", [rows[0].id]);
  await client.query(
    "insert into audit_log (action, summary) values ('ตั้งรหัสผู้ดูแลระบบจาก server', $1)",
    [username],
  );
} finally {
  await client.end();
}

console.log(`
  ชื่อผู้ใช้:           ${username}
  รหัสผ่านชั่วคราว:  ${password}

  จดไว้ แล้วเข้าสู่ระบบเพื่อตั้งรหัสของคุณเอง (รหัสนี้จะไม่แสดงอีก)
`);
