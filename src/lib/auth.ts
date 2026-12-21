import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import { db } from "./db";
import { COOKIE, signSession, verifySession, type SessionPayload } from "./session";

export async function getSession(): Promise<SessionPayload | null> {
  return verifySession((await cookies()).get(COOKIE)?.value);
}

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

export async function login(username: string, password: string): Promise<boolean> {
  const u = await db.user.findUnique({ where: { username: username.trim().toLowerCase() } });
  if (!u || !u.active || !(await bcrypt.compare(password, u.passwordHash))) return false;
  const token = await signSession({ uid: u.id, username: u.username, name: u.name, role: u.role });
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 12,
  });
  return true;
}

export async function logout() {
  (await cookies()).delete(COOKIE);
}

export const hashPassword = (p: string) => bcrypt.hash(p, 10);
