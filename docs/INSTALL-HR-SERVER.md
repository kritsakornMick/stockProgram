# ติดตั้งบน server เครื่องเดียวกับระบบ HR

ใช้กับ server ของ Speedy ที่มีระบบ HR หน้ารวม และการตลาดอยู่แล้ว
`caddy` ของระบบ HR เป็นประตูรับทุกเว็บ ระบบสต็อคจึงไม่เปิดพอร์ตเอง แต่ต่อเข้ากับ `caddy` ตัวนั้น
ฐานข้อมูลและรูปของระบบสต็อคแยกจากระบบอื่นทั้งหมด

คำสั่งทั้งหมดรันบน server ด้วย user `deploy`

## 1. เตรียมก่อน

- **โดเมน:** สร้างชื่อใหม่ที่ [DuckDNS](https://www.duckdns.org) เช่น `speedy-stock` แล้วใส่ IP ของ server
  (ถ้าใช้โดเมนบริษัท ให้เพิ่ม A record) ตรวจด้วย `nslookup speedy-stock.duckdns.org` ต้องได้ IP ของ server
- **ระบบ HR:** ต้องเปิดอยู่ และเป็นรุ่นที่รู้จัก `STOCK_DOMAIN` แล้ว ตรวจด้วย `grep -c STOCK_DOMAIN /opt/hr/Caddyfile`
  ถ้าได้ `0` ให้ merge การแก้ใน repo hrProgram แล้วสั่ง `cd /opt/hr && git pull` ก่อน
- **แรมและพื้นที่:** สั่ง `free -h` ช่อง available ควรเหลือ 2 GB ขึ้นไป และ `df -h /` ควรว่าง 10 GB ขึ้นไป

## 2. ติดตั้ง

```bash
sudo mkdir -p /opt/stock && sudo chown deploy:deploy /opt/stock
git clone -b company-stock https://github.com/kritsakornMick/stockProgram.git /opt/stock
cd /opt/stock
docker compose run --rm setup
echo 'COMPOSE_FILE=compose.yaml:server/shared.yaml' >> .env
docker compose up -d
docker compose run --rm admin
```

บรรทัด `echo` **ห้ามข้าม** เพราะเป็นตัวบอกว่าเครื่องนี้ใช้ `caddy` ของ HR
บรรทัดสุดท้ายแสดงชื่อผู้ใช้และรหัสผ่านชั่วคราว จดไว้ใช้เข้าครั้งแรก

ตรวจ: `docker compose ps` ต้องเห็น `db`, `stock`, `backup` เป็น running และต้อง **ไม่มี** `web`

## 3. เปิดให้เข้าจากอินเทอร์เน็ต

```bash
nano /opt/hr/.env.production     # เพิ่มบรรทัด STOCK_DOMAIN=speedy-stock.duckdns.org
hr up -d
```

มีแค่ `caddy` ที่เริ่มใหม่ ทุกเว็บสะดุดไม่กี่วินาที จากนั้นเปิด `https://speedy-stock.duckdns.org`
เข้าด้วยรหัสชั่วคราวแล้วตั้งรหัสใหม่ทันที เพราะเว็บนี้เปิดจากอินเทอร์เน็ตได้

เปิดได้แล้วจึงเพิ่มปุ่มในหน้ารวม: merge สาขา `feat/add-stock` ของ repo speedy-portal แล้วสั่งบน server

```bash
cd /opt/portal && git pull && portal up -d --build
```

ถ้าใช้ชื่อเว็บอื่น ให้แก้ `href` ของ "ระบบสต็อคสินค้า" ใน `src/app/page.tsx` ของ repo speedy-portal ก่อน

## 4. ส่งชุดสำรองออกนอก server

ระบบสำรองเองทุกคืนไว้ใน `/opt/stock/backups` แต่ถ้า server เสีย ชุดสำรองจะหายไปด้วย
จึงส่งไปเก็บที่เดียวกับระบบ HR และการตลาด (ต้องตั้ง backup ของ HR ตามคู่มือของ HR ข้อ 5 แล้ว)

```bash
sudo bash /opt/stock/server/offsite.sh          # ต้องจบด้วย "ส่ง backup เสร็จ"

# รันทุกคืนตี 3 (หลัง HR และการตลาด)
sudo tee /etc/cron.d/stock >/dev/null <<'CRON'
0 3 * * * root bash -o pipefail -c 'bash /opt/stock/server/offsite.sh 2>&1 | logger -t stock-backup'
CRON
```

ดูผล: `journalctl -t stock-backup --since today`

**เอาชุดสำรองกลับมา** (เช่น ย้ายไป server ใหม่): สั่งบรรทัดนี้ จะได้โฟลเดอร์ `/opt/stock/backups` คืนมา แล้วกู้ตาม [INSTALL.md](INSTALL.md) ข้อ 6

```bash
sudo bash -c 'set -a; source /etc/hr-backup.env; restic restore latest --host hr-server --tag stock --target /'
```

## 5. ใช้งานประจำ

ทุกคำสั่งต้องสั่งใน `/opt/stock` และใช้คู่มือ [INSTALL.md](INSTALL.md) ข้อ 5 ถึง 8 (สำรอง กู้ อัปเดต แก้ปัญหา) ได้เหมือนกัน

| อาการ | วิธีแก้ |
|---|---|
| เว็บสต็อคขึ้น 502 | ระบบสต็อคไม่ได้เปิดอยู่ สั่ง `cd /opt/stock && docker compose up -d` |
| ขึ้นว่า `network speedy-edge ... could not be found` | ระบบ HR ยังไม่ได้เปิด สั่ง `hr up -d` ก่อน |
| ขึ้นว่าพอร์ต 80 ถูกใช้อยู่ | ลืมบรรทัด `COMPOSE_FILE` ในข้อ 2 เพิ่มแล้วสั่ง `docker compose up -d` ใหม่ |
| ไม่มีรูปกุญแจ (https) | โดเมนยังไม่ชี้มาที่ server หรือเพิ่งชี้ ดูด้วย `hr logs caddy` |
