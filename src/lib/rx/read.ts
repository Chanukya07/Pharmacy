import { z } from "zod";
import type { DrugDataProvider } from "../drug/types";
import { UserError } from "../errors";
import { MAX_LINES, parseExtraction } from "./extract";
import { matchLine, type MatchedLine } from "./match";
import type { PrescriptionReader, RxImage } from "./reader";

export const MAX_IMAGE_BYTES = 3_500_000; // under the 4 MB Server Action limit

/** The type from the file's first bytes; the name and declared type are not trusted. */
export function sniffImage(b: Uint8Array): RxImage["mediaType"] | null {
  const at = (offset: number, ...bytes: number[]) => bytes.every((x, i) => b[offset + i] === x);
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

export type Prescription = { patientName: string; doctorName: string; doctorRegNo: string; lines: MatchedLine[]; warnings: string[] };

/** Reads and matches one photo. Nothing is saved: not the image, not the result. */
export async function readPrescription(file: Blob, reader: PrescriptionReader, provider: DrugDataProvider): Promise<Prescription> {
  if (!file.size) throw new UserError("Choose a photo of the prescription");
  if (file.size > MAX_IMAGE_BYTES) throw new UserError("The photo is too large (limit 3.5 MB)");
  const bytes = Buffer.from(await file.arrayBuffer());
  const mediaType = sniffImage(bytes);
  if (!mediaType) throw new UserError("Only JPEG, PNG or WebP photos can be read");

  let found;
  try {
    found = parseExtraction(await reader.read({ mediaType, base64: bytes.toString("base64") }));
  } catch (e) {
    if (e instanceof z.ZodError) throw new UserError("The prescription could not be read. Try a clearer photo.");
    throw e;
  }
  if (!found.lines.length) throw new UserError("No medicines were found. Try a clearer photo of the whole prescription.");

  const lines: MatchedLine[] = [];
  for (const l of found.lines) lines.push(await matchLine(provider, l));
  const warnings = found.dropped ? [`${found.dropped} line(s) could not be used (limit ${MAX_LINES}) — compare with the paper`] : [];
  return { patientName: found.patientName, doctorName: found.doctorName, doctorRegNo: found.doctorRegNo, lines, warnings };
}
