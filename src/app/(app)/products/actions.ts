"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { parseUpload, num } from "@/lib/import";
import { attempt, type FormState } from "@/lib/errors";

const schema = z.object({
  name: z.string().min(1), brand: z.string().default(""), manufacturer: z.string().default(""),
  salt: z.string().default(""), strength: z.string().default(""), form: z.string().default("Tablet"),
  packSize: z.coerce.number().int().min(1), packUnit: z.string().default("strip"),
  hsn: z.string().default("3004"), gstRate: z.coerce.number().int().refine((n) => [0, 5, 18, 40].includes(n), "must be 0, 5, 18 or 40"),
  schedule: z.enum(["NONE", "H", "H1", "X"]), reorderLevel: z.coerce.number().int().min(0).default(0),
});

const norm = (s: string) => s.trim().toLowerCase();

export async function saveProduct(_: FormState, fd: FormData): Promise<FormState> {
  await requireUser();
  return attempt(async () => {
    const d = schema.parse(Object.fromEntries(fd));
    const data = { ...d, salt: norm(d.salt), strength: norm(d.strength) };
    const id = String(fd.get("id") ?? "");
    if (id) await db.product.update({ where: { id }, data });
    else await db.product.create({ data });
    revalidatePath("/products");
  });
}

export async function toggleProduct(id: string, active: boolean) {
  await requireUser();
  await db.product.update({ where: { id }, data: { active } });
  revalidatePath("/products");
}

export type ImportResult = { created: number; updated: number; errors: string[] } | null;

export async function importProducts(_: ImportResult, fd: FormData): Promise<ImportResult> {
  await requireUser();
  const file = fd.get("file") as File | null;
  if (!file || !file.size) return { created: 0, updated: 0, errors: ["Choose a CSV or Excel file"] };
  const rows = await parseUpload(file);
  let created = 0, updated = 0;
  const errors: string[] = [];
  for (const [i, r] of rows.entries()) {
    try {
      const d = schema.parse({
        name: r.name, brand: r.brand ?? "", manufacturer: r.manufacturer ?? "", salt: r.salt ?? r.composition ?? "",
        strength: r.strength ?? "", form: r.form || "Tablet", packSize: num(r.packsize, 1) || 1, packUnit: r.packunit || "strip",
        hsn: r.hsn || "3004", gstRate: num(r.gstrate ?? r.gst, 5), schedule: (r.schedule || "NONE").toUpperCase(),
        reorderLevel: num(r.reorderlevel, 0),
      });
      const data = { ...d, salt: norm(d.salt), strength: norm(d.strength) };
      const ex = await db.product.findFirst({ where: { name: { equals: d.name, mode: "insensitive" }, strength: data.strength, packSize: d.packSize } });
      if (ex) { await db.product.update({ where: { id: ex.id }, data }); updated++; }
      else { await db.product.create({ data }); created++; }
    } catch (e) {
      errors.push(`Row ${i + 2}: ${e instanceof z.ZodError ? e.issues.map((x) => x.path.join(".") + " " + x.message).join(", ") : String(e)}`);
    }
  }
  revalidatePath("/products");
  return { created, updated, errors: errors.slice(0, 20) };
}
