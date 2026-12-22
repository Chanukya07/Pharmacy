// Pure maths for returning part of a sold line.

export type Amounts = { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; costPaise: number };

/**
 * Share of a sold line being returned. Uses cumulative rounding, so any sequence of partial returns
 * that ends up returning everything adds up to exactly the original amounts.
 */
export function returnShare(sold: Amounts & { qty: number }, returnedBefore: number, qty: number) {
  if (!Number.isInteger(qty) || qty <= 0 || returnedBefore + qty > sold.qty) throw new Error("Invalid return quantity");
  const part = (v: number) => Math.round((v * (returnedBefore + qty)) / sold.qty) - Math.round((v * returnedBefore) / sold.qty);
  const a = {
    taxablePaise: part(sold.taxablePaise), cgstPaise: part(sold.cgstPaise), sgstPaise: part(sold.sgstPaise),
    igstPaise: part(sold.igstPaise), costPaise: part(sold.costPaise),
  };
  return { ...a, totalPaise: a.taxablePaise + a.cgstPaise + a.sgstPaise + a.igstPaise };
}

/** Refund in whole rupees. The return that completes a bill refunds exactly what is left of it. */
export function refundAmount(billTotal: number, refundedBefore: number, itemsTotal: number, completesBill: boolean) {
  const left = billTotal - refundedBefore;
  return completesBill ? left : Math.min(left, Math.round(itemsTotal / 100) * 100);
}
