import type { Metadata } from "next";

import { UserList } from "@/app/(app)/users/user-list";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { listAudit, listUsers } from "@/lib/queries";

export const metadata: Metadata = { title: "ผู้ใช้งาน" };

export default async function UsersPage() {
  const user = await requireUser({ admin: true });
  const [users, changes] = await Promise.all([listUsers(), listAudit(50)]);
  return (
    <>
      <PageHeader
        title="ผู้ใช้งาน"
        description="พนักงานรับเข้า เบิกออก และเพิ่มสินค้าได้ ผู้ดูแลระบบปรับยอด นำเข้าไฟล์ และจัดการผู้ใช้ได้ด้วย"
      />
      <UserList users={users} currentUserId={user.id} />

      <h2 className="mt-8 mb-3 text-xl font-bold">
        ประวัติการแก้ไขสินค้าและผู้ใช้ (50 รายการล่าสุด)
      </h2>
      {changes.length === 0 ? (
        <p className="text-muted-foreground">ยังไม่มีการแก้ไข</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {changes.map((change) => (
            <li key={change.id} className="px-4 py-2.5">
              <strong>{change.action}</strong> {change.summary}
              <span className="block text-[13px] text-muted-foreground">
                {formatDateTime(change.at)} · {change.by ?? "ระบบ"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
