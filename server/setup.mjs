// Makes the settings file (.env) with random database passwords. Never touches one that is already there:
// new passwords would lock the system out of its own database.
import { randomBytes } from "node:crypto";
import { chownSync, existsSync, statSync, writeFileSync } from "node:fs";

const FILE = "/work/.env";

if (existsSync(FILE)) {
  console.log("มีไฟล์ .env อยู่แล้ว ไม่ได้เปลี่ยนอะไร");
  process.exit(0);
}

const password = () => randomBytes(24).toString("hex");
writeFileSync(
  FILE,
  `# ค่าตั้งของระบบสต็อก สร้างโดยอัตโนมัติ ห้ามส่งให้ใครและห้ามอัปขึ้น GitHub

# ที่อยู่ของเว็บ
#   :80                     เปิดด้วยเลข IP ของ server ในออฟฟิศ (http)
#   stock.example.com       มีโดเมน: ได้ https อัตโนมัติ
SITE_ADDRESS=:80

# ช่องทาง (port) ที่เปิดบน server เปลี่ยนเมื่อมีโปรแกรมอื่นใช้อยู่
HTTP_PORT=80
HTTPS_PORT=443

# รหัสผ่านภายในระหว่างเว็บกับฐานข้อมูล ห้ามแก้หลังเริ่มใช้งาน
OWNER_DB_PASSWORD=${password()}
APP_DB_PASSWORD=${password()}
`,
  { mode: 0o600 },
);
// Made by root inside Docker: hand it to the owner of the folder.
const { uid, gid } = statSync("/work");
chownSync(FILE, uid, gid);
console.log("สร้างไฟล์ .env แล้ว ต่อไปสั่ง: docker compose up -d");
