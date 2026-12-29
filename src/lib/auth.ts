import "server-only";

import { createHash, randomBytes } from "node:crypto";

import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";

import { hashPassword, verifyPassword } from "../../db/password.mjs";
import { query } from "@/lib/db";

// Sign-in with a username and a password. The browser holds a random token in a cookie that page
// scripts cannot read; the database holds only the hash of it, so a copy of the database cannot be
// used to sign in. Every page and every action asks requireUser() / currentUser() again.

const COOKIE = "stock_session";
const SESSION_HOURS = 12;
const MAX_FAILED = 5;
const LOCK_MINUTES = 5;

export type Role = "admin" | "staff";
export type CurrentUser = {
  id: string;
  username: string;
  fullName: string;
  role: Role;
  mustChangePassword: boolean;
};

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export const currentUser = cache(async (): Promise<CurrentUser | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const [user] = await query<CurrentUser>(
    `select u.id, u.username, u.full_name as "fullName", u.role,
            u.must_change_password as "mustChangePassword"
       from sessions s join app_users u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now() and u.is_active`,
    [hashToken(token)],
  );
  return user ?? null;
});

// For pages. Not signed in: the login page. A temporary password: it must be changed first. An
// admin page opened by anybody else does not exist for them.
export async function requireUser(
  options: { admin?: boolean; allowTemporaryPassword?: boolean } = {},
): Promise<CurrentUser> {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword && !options.allowTemporaryPassword) {
    redirect("/account");
  }
  if (options.admin && user.role !== "admin") notFound();
  return user;
}

// For actions and files: null when the caller may not do this.
export async function allowedUser(
  options: { admin?: boolean } = {},
): Promise<CurrentUser | null> {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return null;
  if (options.admin && user.role !== "admin") return null;
  return user;
}

async function startSession(userId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  await query("delete from sessions where expires_at < now()");
  await query(
    `insert into sessions (token_hash, user_id, expires_at)
     values ($1, $2, now() + make_interval(hours => $3))`,
    [hashToken(token), userId, SESSION_HOURS],
  );
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    // Over https the cookie never travels on a plain connection. On an office network without https
    // the browser would refuse a secure cookie, so there it is a normal one.
    secure: (await headers()).get("x-forwarded-proto") === "https",
    path: "/",
    maxAge: SESSION_HOURS * 3600,
  });
}

// A hash of nothing in particular: an unknown name takes as long to refuse as a wrong password, so the
// answer time does not tell which names exist.
const NOBODY = hashPassword(randomBytes(16).toString("hex"));

export async function signIn(
  username: string,
  password: string,
): Promise<"ok" | "wrong" | "locked"> {
  const [user] = await query<{
    id: string;
    password_hash: string;
    is_active: boolean;
    locked: boolean;
  }>(
    `select id, password_hash, is_active, coalesce(locked_until > now(), false) as locked
       from app_users where username = $1`,
    [username.trim().toLowerCase()],
  );
  if (user?.locked) return "locked";
  const correct = await verifyPassword(
    password,
    user?.password_hash ?? (await NOBODY),
  );
  if (!user) return "wrong";
  if (!correct || !user.is_active) {
    await query(
      `update app_users
          set failed_logins = case when failed_logins + 1 >= $2 then 0 else failed_logins + 1 end,
              locked_until = case when failed_logins + 1 >= $2
                                  then now() + make_interval(mins => $3) end
        where id = $1`,
      [user.id, MAX_FAILED, LOCK_MINUTES],
    );
    return "wrong";
  }
  await query(
    "update app_users set failed_logins = 0, locked_until = null, last_login_at = now() where id = $1",
    [user.id],
  );
  await startSession(user.id);
  return "ok";
}

export async function signOut(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) {
    await query("delete from sessions where token_hash = $1", [
      hashToken(token),
    ]);
  }
  jar.delete(COOKIE);
}

// Sets a password and signs the person out everywhere; the caller itself stays signed in.
export async function setPassword(
  userId: string,
  password: string,
  options: { temporary: boolean },
): Promise<void> {
  await query(
    `update app_users
        set password_hash = $2, must_change_password = $3, failed_logins = 0, locked_until = null
      where id = $1`,
    [userId, await hashPassword(password), options.temporary],
  );
  await query("delete from sessions where user_id = $1", [userId]);
  if (!options.temporary) await startSession(userId);
}

export async function passwordMatches(
  userId: string,
  password: string,
): Promise<boolean> {
  const [user] = await query<{ password_hash: string }>(
    "select password_hash from app_users where id = $1",
    [userId],
  );
  return user ? verifyPassword(password, user.password_hash) : false;
}
