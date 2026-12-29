# สำหรับคนแก้โค้ด

Next.js + PostgreSQL ไม่มีบริการภายนอก

| ที่ไหน | มีอะไร |
|---|---|
| `db/migrations` | โครงสร้างฐานข้อมูล และ `post_stock()` ทางเดียวที่ยอดสต็อกเปลี่ยนได้ |
| `src/actions` | คำสั่งบันทึก ตรวจสิทธิ์และข้อมูลทุกครั้ง |
| `src/lib/queries.ts` | ทุกอย่างที่หน้าจอและ Excel อ่าน |
| `src/lib/auth.ts` | เข้าสู่ระบบ และ `requireUser()` / `allowedUser()` |
| `src/app/(app)` | หน้าจอ |
| `server`, `compose.yaml`, `Dockerfile` | การติดตั้ง สำรอง และกู้ข้อมูล |

## รันในเครื่อง

```
docker run -d --name stock-dev-db -p 127.0.0.1:55432:5432 -e POSTGRES_USER=stock_owner -e POSTGRES_PASSWORD=owner-dev -e POSTGRES_DB=stock postgres:17-alpine
npm ci
cp .env.example .env.local
DATABASE_OWNER_URL=postgres://stock_owner:owner-dev@127.0.0.1:55432/stock APP_DB_PASSWORD=app-dev npm run db:migrate
DATABASE_URL=postgres://stock_app:app-dev@127.0.0.1:55432/stock node db/create-admin.mjs
npm run dev
```

## เทสต์

- `npm test` กฎต่างๆ ที่ไม่ใช้ฐานข้อมูล
- `npm run test:db` กฎของฐานข้อมูล สร้างฐานชั่วคราวแล้วลบเอง (ใช้ `stock-dev-db` ด้านบน)
- `npm run test:e2e` ใช้งานผ่านเบราว์เซอร์จริง ต้องมีระบบเปิดอยู่ ห้ามใช้กับระบบจริงเพราะเพิ่มข้อมูลทดสอบ

  ```
  E2E_BASE_URL=http://localhost:3000 E2E_ADMIN_PASSWORD=<รหัสชั่วคราวที่ยังไม่ได้ใช้> npm run test:e2e
  ```

## เปลี่ยนฐานข้อมูล

เพิ่มไฟล์ใหม่ใน `db/migrations` เช่น `002_xxx.sql` ห้ามแก้ไฟล์ที่ลงไปแล้ว ระบบลงให้เองตอน `docker compose up -d --build`
เพิ่มหรือเปลี่ยนชื่อหัวข้อสินค้าก็ทำด้วยวิธีนี้
