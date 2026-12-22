"use server";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { hashPassword, requireOwner } from "@/lib/auth";
import { attempt, UserError, type FormState } from "@/lib/errors";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

export async function saveStore(_: FormState, fd: FormData): Promise<FormState> {
  await requireOwner();
  return attempt(async () => {
    const data = {
      storeName: s(fd, "storeName"), address: s(fd, "address"), phone: s(fd, "phone"), gstin: s(fd, "gstin"), stateCode: s(fd, "stateCode"),
      dlNo: s(fd, "dlNo"), pharmacist: s(fd, "pharmacist"), invoicePrefix: s(fd, "invoicePrefix") || "INV", printFormat: s(fd, "printFormat"),
      footerNote: s(fd, "footerNote"), lowStockLevel: Number(fd.get("lowStockLevel")) || 10, nearExpiryDays: Number(fd.get("nearExpiryDays")) || 90,
    };
    await db.setting.upsert({ where: { id: 1 }, update: data, create: { id: 1, ...data } });
    revalidatePath("/settings");
  });
}

export async function addUser(_: FormState, fd: FormData): Promise<FormState> {
  await requireOwner();
  return attempt(async () => {
    const username = s(fd, "username").toLowerCase(), password = s(fd, "password");
    if (!username || password.length < 6) throw new UserError("Username and a password of 6+ characters are required");
    await db.user.create({ data: { username, name: s(fd, "name") || username, role: s(fd, "role") === "OWNER" ? "OWNER" : "STAFF", passwordHash: await hashPassword(password) } });
    revalidatePath("/settings");
  });
}

export async function setUserActive(id: string, active: boolean, _: FormState): Promise<FormState> {
  const me = await requireOwner();
  return attempt(async () => {
    if (me.uid === id) throw new UserError("You cannot disable your own account");
    // Bumping the version signs the user out everywhere.
    await db.user.update({ where: { id }, data: { active, sessionVersion: { increment: 1 } } });
    revalidatePath("/settings");
  });
}

export async function resetPassword(_: FormState, fd: FormData): Promise<FormState> {
  await requireOwner();
  return attempt(async () => {
    const password = s(fd, "password");
    if (password.length < 6) throw new UserError("Password must be 6+ characters");
    await db.user.update({
      where: { id: s(fd, "id") },
      data: { passwordHash: await hashPassword(password), sessionVersion: { increment: 1 }, failedLogins: 0, lockedUntil: null },
    });
    revalidatePath("/settings");
  });
}
