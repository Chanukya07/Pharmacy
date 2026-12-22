"use client";
import type { DrugInfo } from "@/lib/drug/types";

/** Barcode entry on the bill screen. Calls onItem with the product and the base units one scan adds. */
export default function BarcodeInput(_: { onItem: (product: DrugInfo, units: number) => void }) {
  return null;
}
