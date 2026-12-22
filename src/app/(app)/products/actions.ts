"use server";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { parseUpload } from "@/lib/import";
import { attempt, UserError, type FormState } from "@/lib/errors";
import { importProductRows, lockedChange, norm, productSchema, type ImportResult } from "@/lib/productImport";

export async function saveProduct(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  return attempt(async () => {
    const d = productSchema.parse(Object.fromEntries(fd));
    const data = { ...d, salt: norm(d.salt), strength: norm(d.strength) };
    const id = String(fd.get("id") ?? "");
    if (id) {
      const locked = lockedChange(user.role, await db.product.findUniqueOrThrow({ where: { id } }), data);
      if (locked) throw new UserError(locked);
      await db.product.update({ where: { id }, data });
    } else await db.product.create({ data });
    revalidatePath("/products");
  });
}

export async function toggleProduct(id: string, active: boolean) {
  await requireUser();
  await db.product.update({ where: { id }, data: { active } });
  revalidatePath("/products");
}

export async function importProducts(_: ImportResult, fd: FormData): Promise<ImportResult> {
  const user = await requireUser();
  const file = fd.get("file") as File | null;
  if (!file || !file.size) return { created: 0, updated: 0, errors: ["Choose a CSV or Excel file"] };
  let result: ImportResult;
  try {
    result = await importProductRows(await parseUpload(file), user.role);
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    return { created: 0, updated: 0, errors: [e.message] };
  }
  revalidatePath("/products");
  return result;
}
