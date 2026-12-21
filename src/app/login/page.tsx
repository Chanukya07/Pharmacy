"use client";
import { useActionState } from "react";
import { loginAction } from "./actions";

export default function Login() {
  const [err, action, pending] = useActionState(loginAction, null);
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-4">
      <h1 className="mb-1 text-2xl font-semibold">Pharmacy Desk</h1>
      <p className="mb-6 text-sm" style={{ color: "var(--muted)" }}>Sign in to continue</p>
      <form action={action} className="card space-y-3">
        <div><label className="label">Username</label><input name="username" className="input" autoFocus autoComplete="username" required /></div>
        <div><label className="label">Password</label><input name="password" type="password" className="input" autoComplete="current-password" required /></div>
        {err && <p className="text-sm text-red-600">{err}</p>}
        <button className="btn w-full" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</button>
      </form>
    </main>
  );
}
