"use server";
import { redirect } from "next/navigation";
import { login } from "@/lib/auth";

export async function loginAction(_: string | null, fd: FormData) {
  const error = await login(String(fd.get("username") ?? ""), String(fd.get("password") ?? ""));
  if (error) return error;
  redirect("/");
}
