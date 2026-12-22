// A bill pre-filled by another screen (e.g. the prescription reader). It is handed to the bill screen
// through sessionStorage and is only ever a draft: a person must review and save it.
import type { DrugInfo } from "./drug/types";

export type BillDraft = {
  source: "prescription";
  lines: { product: DrugInfo; units: number }[];
  patientName?: string;
  doctorName?: string;
  doctorRegNo?: string;
  warnings: string[];
};

export const DRAFT_KEY = "billDraft";
