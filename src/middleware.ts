import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, verifySession } from "@/lib/session";

// Only checks the cookie signature. Pages and actions check the account and role against the database,
// so middleware must not redirect away from /login (a disabled user's cookie would loop).
export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const s = await verifySession(req.cookies.get(COOKIE)?.value);
  if (!s && pathname !== "/login") return NextResponse.redirect(new URL("/login", req.url));
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next|favicon.ico|manifest.json|sw.js|icons).*)"] };
