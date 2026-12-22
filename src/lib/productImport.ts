import { z } from "zod";
import type { Role, Schedule } from "@prisma/client";
import { db } from "./db";

export const productSchema = z.object({
  name: z.string().min(1), brand: z.string().default(""), manufacturer: z.string().default(""),
  salt: z.string().default(""), strength: z.string().default(""), form: z.string().default("Tablet"),
  packSize: z.coerce.number().int().min(1), packUnit: z.string().default("strip"),
  hsn: z.string().default("3004"), gstRate: z.coerce.number().int().refine((n) => [0, 5, 18, 40].includes(n), "must be 0, 5, 18 or 40"),
  schedule: z.enum(["NONE", "H", "H1", "X"]), reorderLevel: z.coerce.number().int().min(0).default(0),
});

export const norm = (s: string) => s.trim().toLowerCase();
export const tight = (s: string) => s.replace(/\s+/g, "").toLowerCase();

/** Column names accepted for each field. */
const COLUMNS: Record<string, string[]> = {
  name: ["name"], brand: ["brand"], manufacturer: ["manufacturer"], salt: ["salt", "composition"], strength: ["strength"],
  form: ["form"], packSize: ["packsize"], packUnit: ["packunit"], hsn: ["hsn"], gstRate: ["gstrate", "gst"],
  schedule: ["schedule"], reorderLevel: ["reorderlevel"],
};
const NEW_PRODUCT = { brand: "", manufacturer: "", salt: "", strength: "", form: "Tablet", packSize: 10, packUnit: "strip", hsn: "3004", gstRate: 5, schedule: "NONE", reorderLevel: 0 };

/**
 * Schedule decides whether a prescription is demanded and GST decides the tax, so only the owner
 * may change either on a product that exists. Returns the message to show, or null.
 */
export function lockedChange(role: Role, old: { schedule: Schedule; gstRate: number }, next: { schedule: Schedule; gstRate: number }) {
  return role !== "OWNER" && (old.schedule !== next.schedule || old.gstRate !== next.gstRate)
    ? "Only the owner can change Schedule or GST % on an existing product"
    : null;
}

export type ImportResult = { created: number; updated: number; errors: string[] } | null;

/**
 * Creates or updates products from parsed rows. An existing product only has the fields the file
 * actually fills in changed: a missing column or a blank cell never clears anything.
 */
export async function importProductRows(rows: Record<string, string>[], role: Role): Promise<NonNullable<ImportResult>> {
  let created = 0, updated = 0;
  const errors: string[] = [];
  for (const [i, r] of rows.entries()) {
    try {
      const given: Record<string, string> = {};
      for (const [field, headers] of Object.entries(COLUMNS)) {
        const value = headers.map((h) => r[h]).find(Boolean);
        if (value) given[field] = value;
      }
      if (given.gstRate) given.gstRate = given.gstRate.replace(/\s*%$/, "");
      if (given.schedule) given.schedule = given.schedule.toUpperCase();
      if (given.salt) given.salt = norm(given.salt);
      if (given.strength) given.strength = norm(given.strength);
      if (!given.name) { errors.push(`Row ${i + 2}: name is required`); continue; }

      const matches = (await db.product.findMany({ where: { name: { equals: given.name, mode: "insensitive" } } }))
        .filter((p) => (!given.strength || tight(p.strength) === tight(given.strength)) && (!given.packSize || p.packSize === Number(given.packSize)));
      if (matches.length > 1) { errors.push(`Row ${i + 2}: several products are called "${given.name}". Add strength and packSize columns.`); continue; }

      const [old] = matches;
      const data = productSchema.parse({ ...(old ?? NEW_PRODUCT), ...given });
      if (old) {
        const locked = lockedChange(role, old, data);
        if (locked) { errors.push(`Row ${i + 2}: ${locked}`); continue; }
        const changes = Object.fromEntries(Object.keys(given).map((k) => [k, data[k as keyof typeof data]]));
        await db.product.update({ where: { id: old.id }, data: changes });
        updated++;
      } else {
        await db.product.create({ data });
        created++;
      }
    } catch (e) {
      errors.push(`Row ${i + 2}: ${e instanceof z.ZodError ? e.issues.map((x) => x.path.join(".") + " " + x.message).join(", ") : String(e)}`);
    }
  }
  return { created, updated, errors: errors.slice(0, 20) };
}
