"use client";

import { KeyRoundIcon, PencilIcon, UserPlusIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import {
  createUserAction,
  resetPasswordAction,
  updateUserAction,
} from "@/actions/users";
import {
  FormField,
  FormMessage,
  NativeSelect,
} from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useHydrated } from "@/components/use-hydrated";
import { formatDateTime } from "@/lib/dates";
import type { UserRow } from "@/lib/queries";

type Role = UserRow["role"];
const ROLES: Record<Role, string> = {
  staff: "พนักงาน",
  admin: "ผู้ดูแลระบบ",
};

type Open =
  | { kind: "new" }
  | { kind: "edit"; user: UserRow }
  | { kind: "reset"; user: UserRow }
  | { kind: "password"; username: string; password: string }
  | null;

export function UserList({
  users,
  currentUserId,
}: {
  users: UserRow[];
  currentUserId: string;
}) {
  const hydrated = useHydrated();
  const [open, setOpen] = useState<Open>(null);
  return (
    <>
      <Button
        type="button"
        className="mb-4"
        disabled={!hydrated}
        onClick={() => setOpen({ kind: "new" })}
      >
        <UserPlusIcon aria-hidden="true" />
        เพิ่มผู้ใช้
      </Button>
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {users.map((user) => (
          <li
            key={user.id}
            data-testid={`user-${user.username}`}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
          >
            <span className="min-w-0">
              <span className="block font-semibold">
                {user.fullName}
                {user.id === currentUserId ? " (คุณ)" : ""}
              </span>
              <span className="block text-[14px] text-muted-foreground">
                {user.username} · {ROLES[user.role]}
                {user.isActive ? "" : " · ปิดใช้งาน"}
                {user.isActive && user.mustChangePassword
                  ? " · ยังไม่ได้ตั้งรหัสผ่านเอง"
                  : ""}
                {user.lastLoginAt
                  ? ` · เข้าล่าสุด ${formatDateTime(user.lastLoginAt)}`
                  : ""}
              </span>
            </span>
            <span className="flex flex-wrap gap-2">
              {user.id !== currentUserId ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={!hydrated}
                  onClick={() => setOpen({ kind: "reset", user })}
                >
                  <KeyRoundIcon aria-hidden="true" />
                  ตั้งรหัสใหม่
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={!hydrated}
                onClick={() => setOpen({ kind: "edit", user })}
              >
                <PencilIcon aria-hidden="true" />
                แก้ไข
              </Button>
            </span>
          </li>
        ))}
      </ul>

      <Dialog
        open={open !== null}
        onOpenChange={(value) => (value ? null : setOpen(null))}
      >
        <DialogContent>
          {open?.kind === "new" || open?.kind === "edit" ? (
            <UserForm
              key={open.kind === "edit" ? open.user.id : "new"}
              user={open.kind === "edit" ? open.user : null}
              isSelf={open.kind === "edit" && open.user.id === currentUserId}
              onDone={setOpen}
            />
          ) : open?.kind === "reset" ? (
            <ResetPassword user={open.user} onDone={setOpen} />
          ) : open?.kind === "password" ? (
            <TemporaryPassword
              username={open.username}
              password={open.password}
              onDone={() => setOpen(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function UserForm({
  user,
  isSelf,
  onDone,
}: {
  user: UserRow | null;
  isSelf: boolean;
  onDone: (next: Open) => void;
}) {
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState(user?.fullName ?? "");
  const [role, setRole] = useState<Role>(user?.role ?? "staff");
  const [isActive, setIsActive] = useState(user?.isActive ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (user) {
        const result = await updateUserAction({
          id: user.id,
          fullName,
          role,
          isActive,
        });
        if (!result.ok) return setError(result.error);
        toast.success("บันทึกแล้ว");
        onDone(null);
      } else {
        const result = await createUserAction({ username, fullName, role });
        if (!result.ok) return setError(result.error);
        onDone({ kind: "password", ...result });
      }
    } catch {
      setError("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      method="post"
      onSubmit={submit}
      className="flex flex-col gap-4"
      noValidate
    >
      <DialogTitle className="text-lg font-bold">
        {user ? `แก้ไข ${user.username}` : "เพิ่มผู้ใช้"}
      </DialogTitle>
      {error ? <FormMessage>{error}</FormMessage> : null}
      {user ? null : (
        <FormField
          label="ชื่อผู้ใช้ (ใช้เข้าสู่ระบบ)"
          htmlFor="new-username"
          hint="ภาษาอังกฤษหรือตัวเลข เช่น somchai"
        >
          <Input
            id="new-username"
            value={username}
            maxLength={40}
            autoCapitalize="none"
            autoComplete="off"
            onChange={(event) => setUsername(event.target.value)}
          />
        </FormField>
      )}
      <FormField label="ชื่อ-นามสกุล" htmlFor="full-name">
        <Input
          id="full-name"
          value={fullName}
          maxLength={100}
          autoComplete="off"
          onChange={(event) => setFullName(event.target.value)}
        />
      </FormField>
      <FormField label="สิทธิ์" htmlFor="role">
        <NativeSelect
          id="role"
          value={role}
          disabled={isSelf}
          onChange={(event) => setRole(event.target.value as Role)}
        >
          {Object.entries(ROLES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      {user && !isSelf ? (
        <label className="flex items-center gap-3 font-semibold">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(event) => setIsActive(event.target.checked)}
            className="size-6 accent-primary"
          />
          เข้าใช้งานได้
        </label>
      ) : null}
      <Button type="submit" disabled={busy}>
        {busy ? "กำลังบันทึก…" : user ? "บันทึก" : "เพิ่มผู้ใช้"}
      </Button>
    </form>
  );
}

function ResetPassword({
  user,
  onDone,
}: {
  user: UserRow;
  onDone: (next: Open) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function reset() {
    setBusy(true);
    setError(null);
    try {
      const result = await resetPasswordAction(user.id);
      if (result.ok) onDone({ kind: "password", ...result });
      else setError(result.error);
    } catch {
      setError("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-4">
      <DialogTitle className="text-lg font-bold">
        ตั้งรหัสผ่านใหม่ให้ {user.fullName}?
      </DialogTitle>
      <DialogDescription className="text-base">
        รหัสเดิมจะใช้ไม่ได้ทันที และเครื่องที่เข้าใช้อยู่จะถูกออกจากระบบ
      </DialogDescription>
      {error ? <FormMessage>{error}</FormMessage> : null}
      <Button type="button" onClick={reset} disabled={busy}>
        {busy ? "กำลังตั้ง…" : "ตั้งรหัสผ่านใหม่"}
      </Button>
    </div>
  );
}

function TemporaryPassword({
  username,
  password,
  onDone,
}: {
  username: string;
  password: string;
  onDone: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <DialogTitle className="text-lg font-bold">รหัสผ่านชั่วคราว</DialogTitle>
      <DialogDescription className="text-base">
        จดแล้วส่งให้เจ้าของบัญชี จะไม่แสดงอีก
        ระบบจะให้ตั้งรหัสใหม่ตอนเข้าครั้งแรก
      </DialogDescription>
      <dl className="rounded-lg bg-muted p-4 text-lg">
        <dt className="text-sm text-muted-foreground">ชื่อผู้ใช้</dt>
        <dd className="font-mono font-bold">{username}</dd>
        <dt className="mt-2 text-sm text-muted-foreground">รหัสผ่าน</dt>
        <dd
          className="font-mono font-bold select-all"
          data-testid="temporary-password"
        >
          {password}
        </dd>
      </dl>
      <Button type="button" onClick={onDone}>
        จดแล้ว
      </Button>
    </div>
  );
}
