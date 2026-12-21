"use client";
import { useState } from "react";
import { savePurchase } from "../actions";
import type { DrugInfo } from "@/lib/drug/types";

type Line = { product?: DrugInfo; query: string; batchNo: string; expiry: string; mrp: string; rate: string; qty: string; free: string };
const blank = (): Line => ({ query: "", batchNo: "", expiry: "", mrp: "", rate: "", qty: "", free: "0" });

export default function PurchaseForm({ suppliers }: { suppliers: { id: string; name: string }[] }) {
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? "");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [lines, setLines] = useState<Line[]>([blank()]);
  const [hits, setHits] = useState<{ i: number; items: DrugInfo[] } | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const set = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  async function search(i: number, q: string) {
    set(i, { query: q, product: undefined });
    if (q.length < 2) return setHits(null);
    const r = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
    setHits({ i, items: await r.json() });
  }
  async function submit() {
    setErr(""); setBusy(true);
    try {
      const valid = lines.filter((l) => l.product);
      await savePurchase({
        supplierId, invoiceNo, date,
        lines: valid.map((l) => ({ productId: l.product!.id, batchNo: l.batchNo, expiry: l.expiry, mrp: Number(l.mrp), rate: Number(l.rate), qty: Number(l.qty || 0), free: Number(l.free || 0) })),
      });
    } catch (e) {
      if (e instanceof Error && !e.message.includes("NEXT_REDIRECT")) setErr(e.message);
    } finally { setBusy(false); }
  }
  return (
    <div className="space-y-3">
      <div className="card grid grid-cols-1 gap-3 md:grid-cols-3">
        <div><label className="label">Supplier</label><select className="input" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        <div><label className="label">Invoice no.</label><input className="input" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} /></div>
        <div><label className="label">Date</label><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></div>
      </div>
      <div className="space-y-2">
        {lines.map((l, i) => (
          <div key={i} className="card relative grid grid-cols-2 gap-2 md:grid-cols-7">
            <div className="relative col-span-2 md:col-span-2">
              <label className="label">Medicine</label>
              <input className="input" value={l.product ? l.product.name : l.query} onChange={(e) => search(i, e.target.value)} placeholder="Search…" />
              {hits?.i === i && !l.product && hits.items.length > 0 && (
                <ul className="absolute z-10 mt-1 max-h-56 w-full overflow-auto rounded-lg border bg-white shadow">
                  {hits.items.map((d) => (
                    <li key={d.id}><button type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-stone-50"
                      onClick={() => { set(i, { product: d }); setHits(null); }}>{d.name} <span className="text-xs text-stone-500">{d.salt} {d.strength}</span></button></li>
                  ))}
                </ul>
              )}
            </div>
            <div><label className="label">Batch</label><input className="input" value={l.batchNo} onChange={(e) => set(i, { batchNo: e.target.value })} /></div>
            <div><label className="label">Expiry (MM/YY)</label><input className="input" value={l.expiry} onChange={(e) => set(i, { expiry: e.target.value })} placeholder="08/27" /></div>
            <div><label className="label">MRP / pack</label><input type="number" step="0.01" className="input" value={l.mrp} onChange={(e) => set(i, { mrp: e.target.value })} /></div>
            <div><label className="label">Rate / pack</label><input type="number" step="0.01" className="input" value={l.rate} onChange={(e) => set(i, { rate: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-2">
              <div><label className="label">Qty</label><input type="number" className="input" value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} /></div>
              <div><label className="label">Free</label><input type="number" className="input" value={l.free} onChange={(e) => set(i, { free: e.target.value })} /></div>
            </div>
            {lines.length > 1 && <button type="button" className="absolute right-2 top-1 text-xs text-red-600" onClick={() => setLines(lines.filter((_, k) => k !== i))}>Remove</button>}
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <button type="button" className="btn-ghost" onClick={() => setLines([...lines, blank()])}>+ Add line</button>
        <button type="button" className="btn" disabled={busy} onClick={submit}>{busy ? "Saving…" : "Save purchase"}</button>
      </div>
      {err && <p className="text-sm text-red-600">{err}</p>}
    </div>
  );
}
