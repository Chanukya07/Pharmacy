"use server";
import { requireUser } from "@/lib/auth";
import { getDrugProvider } from "@/lib/drug";
import { attempt, UserError } from "@/lib/errors";
import { readPrescription, type Prescription } from "@/lib/rx/read";
import { claudeReader } from "@/lib/rx/reader";

export async function readRx(fd: FormData): Promise<{ error?: string; rx?: Prescription }> {
  await requireUser();
  let rx: Prescription | undefined;
  const res = await attempt(async () => {
    const reader = claudeReader();
    if (!reader) throw new UserError("Prescription reading is not configured");
    const file = fd.get("photo");
    if (!(file instanceof Blob)) throw new UserError("Choose a photo of the prescription");
    rx = await readPrescription(file, reader, getDrugProvider());
  });
  return res?.error ? { error: res.error } : { rx };
}
