import { LogOutIcon } from "lucide-react";

import { SubmitButton } from "@/components/submit-button";
import { signOutAction } from "@/features/auth/actions";

// Escape hatch on the setup pages (password, MFA), where the app shell is not shown.
export function SignOutLink() {
  return (
    <form action={signOutAction} className="border-t border-border pt-4">
      <SubmitButton variant="ghost" pendingLabel="กำลังออก…">
        <LogOutIcon aria-hidden="true" />
        ออกจากระบบ
      </SubmitButton>
    </form>
  );
}
