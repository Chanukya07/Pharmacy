import Nav from "@/components/Nav";
import { requireUser, logout } from "@/lib/auth";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requireUser();
  async function logoutAction() {
    "use server";
    await logout();
    redirect("/login");
  }
  return (
    <>
      <Nav name={s.name} role={s.role} logoutAction={logoutAction} />
      <main className="mx-auto max-w-7xl px-4 py-5">{children}</main>
    </>
  );
}
