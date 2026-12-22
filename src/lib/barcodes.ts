// Database side of barcodes. Callers (server actions) check the login first.
import type { Role } from "@prisma/client";
import { db } from "./db";
import { LocalProvider } from "./drug/LocalProvider";
import type { DrugInfo } from "./drug/types";
import { UserError } from "./errors";
import { normaliseCode, type ScanBatch } from "./barcode";

export const BAD_CODE = "This is not a product barcode that can be used. Scan the barcode (lines or GS1 square) on the strip or box.";

export type Scanned =
  | { code: string; unknown: true }
  | { code: string; unknown?: false; product: DrugInfo; units: number; batches: ScanBatch[] };

export async function findByBarcode(raw: string): Promise<Scanned> {
  const code = normaliseCode(raw);
  if (!code) throw new UserError(BAD_CODE);
  const link = await db.barcode.findUnique({ where: { code }, include: { product: { include: { batches: true } } } });
  if (!link) return { code, unknown: true };
  if (!link.product.active) throw new UserError(`${link.product.name} is disabled, so it cannot be billed.`);
  const product = await LocalProvider.getById(link.productId);
  const batches = link.product.batches.map(({ id, batchNo, expiry, qty, mrpPaise }) => ({ id, batchNo, expiry, qty, mrpPaise }));
  return { code, product: product!, units: link.units, batches };
}

export class LinkConflict extends UserError {
  constructor(public current: { productId: string; name: string; units: number }, message: string) {
    super(message);
  }
}

/**
 * Links a code to a product. Anyone may link a new code. Changing an existing link needs the owner
 * and `replaceProductId` naming the product it is linked to now, so nothing is overwritten by accident.
 */
export async function linkBarcode(input: { code: string; productId: string; units: number; role: Role; replaceProductId?: string }) {
  const code = normaliseCode(input.code);
  if (!code) throw new UserError(BAD_CODE);
  const { productId, units } = input;
  if (!Number.isInteger(units) || units < 1 || units > 100000) throw new UserError("Units per scan must be a whole number, 1 or more");
  const product = await db.product.findUnique({ where: { id: productId } });
  if (!product?.active) throw new UserError("Choose an active product");

  const find = () => db.barcode.findUnique({ where: { code }, include: { product: true } });
  let existing = await find();
  if (!existing) {
    const made = await db.barcode.createMany({ data: [{ code, productId, units }], skipDuplicates: true });
    if (made.count) return code;
    existing = (await find())!; // someone linked it a moment ago
  }
  if (existing.productId === productId && existing.units === units) return code;

  const current = { productId: existing.productId, name: existing.product.name, units: existing.units };
  const is = `${code} is already linked to ${current.name} (${current.units} units)`;
  if (input.role !== "OWNER") throw new LinkConflict(current, `${is}. Only the owner can change it.`);
  if (input.replaceProductId !== existing.productId) throw new LinkConflict(current, `${is}. Confirm to replace that link.`);
  await db.barcode.update({ where: { code, productId: existing.productId }, data: { productId, units } });
  return code;
}

export async function unlinkBarcode(code: string, role: Role) {
  if (role !== "OWNER") throw new UserError("Only the owner can unlink a barcode");
  await db.barcode.deleteMany({ where: { code } });
}
