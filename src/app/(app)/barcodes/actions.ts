"use server";
import { revalidatePath } from "next/cache";
import { requireOwner, requireUser } from "@/lib/auth";
import { findByBarcode, linkBarcode, LinkConflict, unlinkBarcode, type Scanned } from "@/lib/barcodes";
import { LocalProvider } from "@/lib/drug/LocalProvider";
import { attempt } from "@/lib/errors";

export async function scanCode(code: string): Promise<{ error?: string; scan?: Scanned }> {
  await requireUser();
  let scan: Scanned | undefined;
  const res = await attempt(async () => { scan = await findByBarcode(String(code)); });
  return { error: res?.error, scan };
}

/** Barcodes belong to the store's own products, whatever drug data provider is configured. */
export async function findProducts(q: string) {
  await requireUser();
  return LocalProvider.searchByName(String(q).slice(0, 100), 8);
}

export async function linkCode(input: { code: string; productId: string; units: number; replaceProductId?: string }) {
  const user = await requireUser();
  let conflict: LinkConflict["current"] | undefined;
  const res = await attempt(async () => {
    try {
      await linkBarcode({
        code: String(input.code), productId: String(input.productId), units: Number(input.units),
        replaceProductId: input.replaceProductId, role: user.role,
      });
    } catch (e) {
      if (e instanceof LinkConflict) conflict = e.current;
      throw e;
    }
    revalidatePath("/barcodes");
  });
  return { error: res?.error, conflict, canReplace: user.role === "OWNER" };
}

export async function unlinkCode(code: string) {
  const user = await requireOwner();
  await unlinkBarcode(String(code), user.role);
  revalidatePath("/barcodes");
}
