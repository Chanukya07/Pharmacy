import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import { db } from "./db";
import { COOKIE, signSession, verifySession, type SessionPayload } from "./session";

/** The signed cookie alone is not trusted: the account must still be active and unchanged. */
export const getSession = cache(async (): Promise<SessionPayload | null> => {
  const s = await verifySession((await cookies()).get(COOKIE)?.value);
  if (!s) return null;
  const u = await db.user.findUnique({ where: { id: s.uid } });
  if (!u || !u.active || u.sessionVersion !== s.ver) return null;
  return { uid: u.id, username: u.username, name: u.name, role: u.role, ver: u.sessionVersion };
});

export async function requireUser(): Promise<SessionPayload> {
  const s = await getSession();
  if (!s) redirect("/login");
  return s;
}

export async function requireOwner(): Promise<SessionPayload> {
  const s = await requireUser();
  if (s.role !== "OWNER") redirect("/");
  return s;
}

const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;

/** Returns null on success, or the message to show. */
export async function login(username: string, password: string): Promise<string | null> {
  const wrong = "Wrong username or password";
  const locked = `Too many wrong attempts. Try again in ${LOCK_MINUTES} minutes.`;
  const u = await db.user.findUnique({ where: { username: username.trim().toLowerCase() } });
  if (!u || !u.active) return wrong;
  if (u.lockedUntil && u.lockedUntil > new Date()) return locked;
  // Count the attempt before checking the password, so parallel guesses cannot slip past the limit.
  const { failedLogins } = await db.user.update({ where: { id: u.id }, data: { failedLogins: { increment: 1 } } });
  if (failedLogins > MAX_FAILURES) return locked;
  if (!(await bcrypt.compare(password, u.passwordHash))) {
    if (failedLogins < MAX_FAILURES) return wrong;
    await db.user.update({ where: { id: u.id }, data: { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60000) } });
    return locked;
  }
  await db.user.update({ where: { id: u.id }, data: { failedLogins: 0, lockedUntil: null } });
  const token = await signSession({ uid: u.id, username: u.username, name: u.name, role: u.role, ver: u.sessionVersion });
  // "Secure" only over https: a shop's other devices reach the app over plain http and would drop it.
  const https = (await headers()).get("x-forwarded-proto")?.split(",")[0].trim() === "https";
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure: https, path: "/", maxAge: 60 * 60 * 12,
  });
  return null;
}

export async function logout() {
  (await cookies()).delete(COOKIE);
}

export const hashPassword = (p: string) => bcrypt.hash(p, 10);
