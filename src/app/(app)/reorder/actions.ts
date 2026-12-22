"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { attempt, type FormState } from "@/lib/errors";
import { parseDays } from "@/lib/reorder";
import { changeOrder, createDrafts, type OrderIntent } from "@/lib/reorderData";

export async function draftOrders(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  let ids: string[] = [];
  const state = await attempt(async () => {
    ids = await createDrafts({
      userId: user.uid,
      days: parseDays(fd.get("days")),
      lines: fd.getAll("pick").map(String).map((productId) => ({
        productId, qtyPacks: Number(fd.get(`packs:${productId}`)), supplierId: String(fd.get(`supplier:${productId}`) ?? "") || undefined,
      })),
    });
    revalidatePath("/reorder");
  });
  if (ids.length === 1) redirect(`/reorder/${ids[0]}`);
  return state;
}

export async function updateOrder(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const intent = String(fd.get("intent")) as OrderIntent;
  const orderId = String(fd.get("orderId"));
  return attempt(async () => {
    await changeOrder({
      orderId,
      intent: intent === "approve" || intent === "cancel" ? intent : "save",
      isOwner: user.role === "OWNER",
      note: fd.has("note") ? String(fd.get("note")) : undefined,
      lines: fd.getAll("item").map(String).map((itemId) => ({ itemId, qtyPacks: Number(fd.get(`packs:${itemId}`)), remove: fd.has(`remove:${itemId}`) })),
    });
    revalidatePath("/reorder", "layout");
  });
}
