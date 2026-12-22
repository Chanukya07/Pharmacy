// Edge-safe session helpers (used by middleware and server code).
import { SignJWT, jwtVerify } from "jose";

export const COOKIE = "pharmacy_session";
export type SessionPayload = { uid: string; username: string; name: string; role: "OWNER" | "STAFF"; ver: number };

const key = () => {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET must be set (32+ chars)");
  return new TextEncoder().encode(s);
};

export const signSession = (p: SessionPayload) =>
  new SignJWT({ ...p }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("12h").sign(key());

export async function verifySession(token?: string): Promise<SessionPayload | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key());
    return payload as unknown as SessionPayload;
  } catch {
    return null;
  }
}
