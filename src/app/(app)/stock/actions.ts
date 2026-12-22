"use server";
import { revalidatePath } from "next/cache";
import { requireOwner, requireUser } from "@/lib/auth";
import { adjustStock } from "@/lib/adjust";
import { returnStock } from "@/lib/supplierReturn";
import { attempt, type FormState } from "@/lib/errors";

/** Return stock of a batch to a supplier (e.g. expired). Removes the quantity from stock. */
export async function returnToSupplier(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  return attempt(async () => {
    await returnStock({
      batchId: String(fd.get("batchId")), supplierId: String(fd.get("supplierId")), qty: Number(fd.get("qty")),
      note: String(fd.get("note") ?? ""), userId: user.uid, role: user.role,
    });
    revalidatePath("/stock");
  });
}

export async function correctStock(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireOwner();
  return attempt(async () => {
    const counted = String(fd.get("qty") ?? "").trim();
    await adjustStock({
      batchId: String(fd.get("batchId")), userId: user.uid, expectedQty: Number(fd.get("expected")),
      newQty: counted === "" ? NaN : Number(counted), reason: String(fd.get("reason") ?? ""),
    });
    revalidatePath("/stock");
  });
}
