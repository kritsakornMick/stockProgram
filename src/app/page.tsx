import { redirect } from "next/navigation";
import { Suspense } from "react";

import { homePathFor } from "@/lib/access";
import { requireUser } from "@/lib/auth";

// "/" has no content of its own: it sends every visitor where they belong. requireUser() sends
// anonymous visitors to /login and applies the password and MFA steps; signed-in users go to
// their role's home.
async function RoleRedirect(): Promise<never> {
  const user = await requireUser();
  redirect(homePathFor(user.role));
}

export default function Home() {
  return (
    <Suspense fallback={null}>
      <RoleRedirect />
    </Suspense>
  );
}
