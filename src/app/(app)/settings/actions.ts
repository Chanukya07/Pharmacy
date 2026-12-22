"use server";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { hashPassword, requireOwner } from "@/lib/auth";
import { isUpiId, logoDataUrl } from "@/lib/branding";
import { passwordProblem } from "@/lib/passwords";
import { isGstin } from "@/lib/gstin";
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
    data.gstin = data.gstin.toUpperCase();
    if (data.gstin && !isGstin(data.gstin)) throw new UserError("GSTIN should be 15 characters, like 36ABCDE1234F1Z5");
    // Invoice and credit note numbers must stay within GST's 16 characters.
    if (!/^[A-Za-z0-9/-]{1,5}$/.test(data.invoicePrefix)) throw new UserError("Invoice prefix: up to 5 letters, numbers, / or -");
    const upiId = s(fd, "upiId");
    if (upiId && !isUpiId(upiId)) throw new UserError("UPI ID should look like name@bank");
    const file = fd.get("logo") as File | null;
    const logo = file?.size ? logoDataUrl(Buffer.from(await file.arrayBuffer())) : fd.get("removeLogo") ? "" : undefined;
    Object.assign(data, { upiId, ...(logo === undefined ? {} : { logo }) });
    await db.setting.upsert({ where: { id: 1 }, update: data, create: { id: 1, ...data } });
    revalidatePath("/settings");
  });
}

export async function addUser(_: FormState, fd: FormData): Promise<FormState> {
  await requireOwner();
  return attempt(async () => {
    const username = s(fd, "username").toLowerCase(), password = s(fd, "password");
    if (!username) throw new UserError("Username is required");
    const problem = passwordProblem(password);
    if (problem) throw new UserError(problem);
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
    const problem = passwordProblem(password);
    if (problem) throw new UserError(problem);
    await db.user.update({
      where: { id: s(fd, "id") },
      data: { passwordHash: await hashPassword(password), sessionVersion: { increment: 1 }, failedLogins: 0, lockedUntil: null },
    });
    revalidatePath("/settings");
  });
}
