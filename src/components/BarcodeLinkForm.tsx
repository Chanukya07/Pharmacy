"use client";
import { useEffect, useState } from "react";
import { findProducts, linkCode } from "@/app/(app)/barcodes/actions";
import type { DrugInfo } from "@/lib/drug/types";

/** Pick a product and the units one scan adds. An existing link is only replaced after an explicit second step. */
export default function BarcodeLinkForm({ code, onCode, onLinked, onCancel }: {
  code: string;
  onCode?: (code: string) => void; // omit to keep the code fixed
  onLinked: (code: string) => void;
  onCancel?: () => void;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<DrugInfo[]>([]);
  const [product, setProduct] = useState<DrugInfo | null>(null);
  const [units, setUnits] = useState("");
  const [err, setErr] = useState("");
  const [replace, setReplace] = useState<{ productId: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { setErr(""); setReplace(null); }, [code, product, units]);
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    let stale = false;
    const t = setTimeout(async () => { const r = await findProducts(q); if (!stale) setHits(r); }, 200);
    return () => { stale = true; clearTimeout(t); };
  }, [q]);

  async function link(replaceProductId?: string) {
    if (!product) return;
    setBusy(true);
    const res = await linkCode({ code, productId: product.id, units: Number(units), replaceProductId });
    setBusy(false);
    if (!res.error) {
      setProduct(null); setQ(""); setUnits("");
      return onLinked(code);
    }
    setErr(res.error);
    setReplace(res.conflict && res.canReplace ? res.conflict : null);
  }

  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); link(); }}>
      {onCode && (
        <div>
          <label className="label" htmlFor="link-code">Barcode</label>
          <input id="link-code" data-barcode className="input" value={code} placeholder="Scan or type" required
            onChange={(e) => onCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
        </div>
      )}
      {product ? (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span><span className="font-medium">{product.name}</span> · pack of {product.packSize}</span>
          <button type="button" className="underline" onClick={() => setProduct(null)}>Change</button>
        </div>
      ) : (
        <div>
          <label className="label" htmlFor="link-product">Product</label>
          <input id="link-product" className="input" value={q} placeholder="Search by name or salt" autoComplete="off"
            onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
          {hits.length > 0 && (
            <ul className="mt-1 max-h-48 overflow-auto rounded-lg border bg-white">
              {hits.map((d) => (
                <li key={d.id}>
                  <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-stone-50"
                    onClick={() => { setProduct(d); setUnits(String(d.packSize)); setHits([]); }}>
                    <span className="font-medium">{d.name}</span> <span className="text-xs text-stone-500">{d.salt} {d.strength}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {product && (
        <div>
          <label className="label" htmlFor="link-units">Units one scan adds (strip = {product.packSize}; box of 10 strips = {product.packSize * 10})</label>
          <input id="link-units" type="number" min="1" step="1" required className="input" value={units} onChange={(e) => setUnits(e.target.value)} />
        </div>
      )}
      {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
      <div className="flex flex-wrap gap-2">
        {replace
          ? <button type="button" className="btn-danger" disabled={busy} onClick={() => link(replace.productId)}>Replace the existing link</button>
          : <button className="btn" disabled={busy || !product || !code.trim()}>Link barcode</button>}
        {onCancel && <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}
