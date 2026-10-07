"use client";

import { useEffect } from "react";

// Full page load to `to`. Used after changes to the session (login, password change, MFA), where
// the Next.js client router cache could otherwise replay a redirect computed for the old session.
export function HardRedirect({ to }: { to: string }) {
  useEffect(() => {
    window.location.assign(to);
  }, [to]);
  return (
    <p role="status" className="text-base text-muted-foreground">
      กำลังเปลี่ยนหน้า…
    </p>
  );
}
