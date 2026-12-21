"use server";
import { redirect } from "next/navigation";
import { login } from "@/lib/auth";

export async function loginAction(_: string | null, fd: FormData) {
  const ok = await login(String(fd.get("username") ?? ""), String(fd.get("password") ?? ""));
  if (!ok) return "Wrong username or password";
  redirect("/");
}
