"use client";

import { KeyRoundIcon, UserCheckIcon, UserXIcon } from "lucide-react";
import { useCallback, useState } from "react";

import { ConfirmAction } from "@/components/confirm-action";
import { OneTimeSecret } from "@/components/one-time-secret";
import {
  deactivateUserAction,
  reactivateUserAction,
  resetPasswordAction,
} from "@/features/users/actions";

// Account status controls on the user detail page. Resetting a password shows the new temporary
// password once; deactivating also blocks the user's sessions.
export function UserActions({
  id,
  isActive,
  isSelf,
}: {
  id: string;
  isActive: boolean;
  isSelf: boolean;
}) {
  const [tempPassword, setTempPassword] = useState<string>();
  const handleReset = useCallback((data?: Record<string, string>) => {
    setTempPassword(data?.tempPassword);
  }, []);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        <ConfirmAction
          triggerLabel="ตั้งรหัสผ่านชั่วคราวใหม่"
          triggerIcon={<KeyRoundIcon aria-hidden="true" />}
          triggerVariant="secondary"
          title="ตั้งรหัสผ่านชั่วคราวใหม่?"
          description="ระบบจะสร้างรหัสผ่านใหม่ให้ผู้ใช้ รหัสเดิมใช้ไม่ได้อีก และผู้ใช้ต้องตั้งรหัสผ่านใหม่ตอนเข้าสู่ระบบ"
          confirmLabel="ตั้งรหัสใหม่"
          action={resetPasswordAction}
          fields={{ id }}
          onSuccess={handleReset}
        />
        {isActive ? (
          isSelf ? null : (
            <ConfirmAction
              triggerLabel="ปิดใช้งานผู้ใช้"
              triggerIcon={<UserXIcon aria-hidden="true" />}
              title="ปิดใช้งานผู้ใช้นี้?"
              description="ผู้ใช้จะเข้าสู่ระบบไม่ได้ และถูกออกจากระบบทันทีที่รีเฟรช เปิดใช้งานกลับได้ภายหลัง"
              confirmLabel="ปิดใช้งาน"
              danger
              action={deactivateUserAction}
              fields={{ id }}
            />
          )
        ) : (
          <ConfirmAction
            triggerLabel="เปิดใช้งานผู้ใช้"
            triggerIcon={<UserCheckIcon aria-hidden="true" />}
            triggerVariant="secondary"
            title="เปิดใช้งานผู้ใช้นี้อีกครั้ง?"
            description="ผู้ใช้จะเข้าสู่ระบบได้อีกครั้งด้วยรหัสผ่านเดิม"
            confirmLabel="เปิดใช้งาน"
            action={reactivateUserAction}
            fields={{ id }}
          />
        )}
      </div>
      {isSelf ? (
        <p className="text-sm text-muted-foreground">
          คุณไม่สามารถปิดใช้งานหรือลดสิทธิ์ของตัวเองได้
        </p>
      ) : null}
      {tempPassword ? (
        <OneTimeSecret label="รหัสผ่านชั่วคราวใหม่" value={tempPassword} />
      ) : null}
    </div>
  );
}
