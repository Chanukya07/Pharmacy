import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, verifySession } from "@/lib/session";

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const s = await verifySession(req.cookies.get(COOKIE)?.value);
  if (!s && pathname !== "/login") return NextResponse.redirect(new URL("/login", req.url));
  if (s && pathname === "/login") return NextResponse.redirect(new URL("/", req.url));
  if (s?.role !== "OWNER" && (pathname.startsWith("/settings") || pathname.startsWith("/reports")))
    return NextResponse.redirect(new URL("/", req.url));
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next|favicon.ico|manifest.json|sw.js|icons).*)"] };
