"use server";
import { revalidatePath } from "next/cache";
import { requireOwner } from "@/lib/auth";
import { attempt, type FormState } from "@/lib/errors";
import { createReturn } from "@/lib/returnSale";

export async function returnBill(saleId: string, _: FormState, fd: FormData): Promise<FormState> {
  const user = await requireOwner();
  return attempt(async () => {
    const lines = fd.get("mode") === "all" ? undefined
      : [...fd.entries()].filter(([k]) => k.startsWith("qty:")).map(([k, v]) => ({ saleItemId: k.slice(4), qty: Number(v) }));
    await createReturn({ saleId, userId: user.uid, reason: String(fd.get("reason") ?? ""), lines });
    revalidatePath(`/sales/${saleId}`);
  });
}
