// What the vision model may tell us about a prescription. Its output is untrusted: it is shaped here,
// with lengths and counts capped, and can only ever become lines on a draft that a person reviews.
import { z } from "zod";

export const MAX_LINES = 30;
export const MAX_QTY = 1000;

export const QTY_UNITS = ["units", "packs", "unknown"] as const;

/** Schema sent to the model. Limits are applied afterwards, by parseExtraction. */
export const modelSchema = z.object({
  patientName: z.string().nullable(),
  doctorName: z.string().nullable(),
  doctorRegNo: z.string().nullable(),
  lines: z.array(z.object({
    name: z.string(),
    genericName: z.string().nullable(),
    strength: z.string().nullable(),
    quantity: z.number().nullable(),
    quantityUnit: z.enum(QTY_UNITS),
    asWritten: z.string(),
    unclear: z.boolean(),
  })),
});

// eslint-disable-next-line no-control-regex
const clean = (s: string, max: number) => s.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const text = (max: number) => z.string().nullish().catch(null).transform((s) => clean(s ?? "", max));

const lineSchema = z.object({
  name: text(120),
  genericName: text(160),
  strength: text(40),
  // Anything that is not a plain whole count is treated as not written.
  quantity: z.number().int().min(1).max(MAX_QTY).nullable().catch(null),
  quantityUnit: z.enum(QTY_UNITS).catch("unknown"),
  asWritten: text(200),
  unclear: z.boolean().catch(true),
});

const extractionSchema = z.object({
  patientName: text(80),
  doctorName: text(80),
  doctorRegNo: text(40),
  lines: z.array(z.unknown()),
});

export type RxLine = z.output<typeof lineSchema>;
export type Extraction = { patientName: string; doctorName: string; doctorRegNo: string; lines: RxLine[]; dropped: number };

/** Throws a ZodError if the answer does not have the expected shape at all. */
export function parseExtraction(raw: unknown): Extraction {
  const top = extractionSchema.parse(raw);
  const lines = top.lines.slice(0, MAX_LINES)
    .map((l) => lineSchema.safeParse(l))
    .flatMap((r) => (r.success && (r.data.name || r.data.genericName) ? [r.data] : []));
  return { ...top, lines, dropped: top.lines.length - lines.length };
}
