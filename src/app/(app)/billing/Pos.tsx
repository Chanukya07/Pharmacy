"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { submitSale } from "./actions";
import { formatINR, invoiceTotals } from "@/lib/gst";
import { addToCart, lineUnits, quoteLine, swapProduct, type CartLine as Line } from "@/lib/cart";
import { DRAFT_KEY, type BillDraft } from "@/lib/draft";
import BarcodeInput from "./BarcodeInput";
import type { DrugInfo } from "@/lib/drug/types";

// A bill that was sent but not yet answered, so a lost connection or reload cannot lose it or bill it twice.
const PENDING_KEY = "pendingBill";
// Not randomUUID: that is missing on plain http, which a shop network uses.
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

export default function Pos({ userId }: { userId: string }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<DrugInfo[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [cust, setCust] = useState({ name: "", phone: "", patient: "", doctor: "", reg: "", address: "", gstin: "", state: "" });
  const [payMode, setPayMode] = useState<"CASH" | "UPI" | "CARD" | "CREDIT">("CASH");
  const [inter, setInter] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<BillDraft | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [savedId, setSavedId] = useState("");
  const requestId = useRef("");

  // Load a pre-filled draft once. It is removed so a reload starts a clean bill.
  useEffect(() => {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) {
      const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? "null");
      if (pending?.userId !== userId) return;
      requestId.current = pending.requestId;
      setLines(pending.lines); setCust(pending.cust); setPayMode(pending.payMode); setInter(pending.inter);
      setErr("The last save got no reply. Press Save again: it will not be billed twice.");
      return;
    }
    sessionStorage.removeItem(DRAFT_KEY);
    const d: BillDraft = JSON.parse(raw);
    setDraft(d);
    setLines(d.lines.reduce((c, l) => addToCart(c, l.product, l.units), [] as Line[]));
    setCust((c) => ({ ...c, patient: d.patientName ?? "", name: d.patientName ?? "", doctor: d.doctorName ?? "", reg: d.doctorRegNo ?? "" }));
  }, [userId]);

  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    const t = setTimeout(async () => setHits(await (await fetch(`/api/search?q=${encodeURIComponent(q)}`)).json()), 150);
    return () => clearTimeout(t);
  }, [q]);

  const rx = lines.some((l) => l.p.schedule !== "NONE");
  const h1 = lines.some((l) => l.p.schedule === "H1" || l.p.schedule === "X");

  const quotes = useMemo(() => lines.map((l) => quoteLine(l, inter)), [lines, inter]);
  const totals = invoiceTotals(quotes.flatMap((x) => x.parts ?? []));
  const blocked = quotes.some((x) => x.problem);

  function add(p: DrugInfo) {
    setLines((ls) => addToCart(ls, p, p.packSize));
    setQ(""); setHits([]); box.current?.focus();
  }
  const set = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  async function showAlts(i: number) {
    const alts: DrugInfo[] = await (await fetch(`/api/search?alternativesFor=${lines[i].p.id}`)).json();
    set(i, { alts });
  }

  function startNewBill() {
    sessionStorage.removeItem(PENDING_KEY);
    requestId.current = "";
    setLines([]); setErr(""); setSavedId("");
  }

  async function save() {
    setErr(""); setSavedId(""); setBusy(true);
    requestId.current ||= newId();
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ userId, requestId: requestId.current, lines, cust, payMode, inter }));
    try {
      const res = await submitSale({
        customerName: cust.name, customerPhone: cust.phone, patientName: cust.patient || cust.name, doctorName: cust.doctor, doctorRegNo: cust.reg, doctorAddress: cust.address,
        customerGstin: cust.gstin, customerState: cust.state,
        payMode, interState: inter, requestId: requestId.current, expectedTotalPaise: totals.totalPaise,
        lines: lines.map((l) => ({ productId: l.p.id, qty: lineUnits(l), discountPct: Number(l.disc || 0) })),
      });
      if (!res) return; // signed out: the pending bill is restored after signing in
      sessionStorage.removeItem(PENDING_KEY);
      if (res.id) return router.push(`/sales/${res.id}`); // stay busy until the invoice opens
      setErr(res.error ?? "Could not save"); setSavedId(res.savedId ?? "");
      if (res.stale) {
        const fresh: DrugInfo[] = await (await fetch(`/api/search?ids=${lines.map((l) => l.p.id).join(",")}`)).json();
        setLines((ls) => ls.map((l) => ({ ...l, p: fresh.find((f) => f.id === l.p.id) ?? l.p })));
      }
      setBusy(false);
    } catch {
      setErr("No reply from the server. Check the connection, then press Save again: it will not be billed twice.");
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <div className="space-y-3">
        {draft && (
          <div className="card space-y-2 border-amber-300 bg-amber-50 text-sm">
            <div className="font-medium">Pre-filled from a prescription. Check every medicine, strength and quantity against the paper.</div>
            {draft.warnings.map((w, i) => <div key={i} className="text-amber-800">• {w}</div>)}
            <label className="flex items-center gap-2"><input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} /> I have checked this bill against the prescription</label>
          </div>
        )}
        <BarcodeInput lines={lines} onItem={(p, units) => setLines((ls) => addToCart(ls, p, units))} />
        <div className="relative">
          <input ref={box} className="input py-3 text-base" autoFocus placeholder="Search medicine by name or salt…" value={q} onChange={(e) => setQ(e.target.value)} />
          {hits.length > 0 && (
            <ul className="absolute z-10 mt-1 max-h-80 w-full overflow-auto rounded-lg border bg-white shadow-lg">
              {hits.map((d) => (
                <li key={d.id}>
                  <button type="button" disabled={!d.inStock} onClick={() => add(d)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-stone-50 disabled:opacity-50">
                    <span><span className="font-medium">{d.name}</span> <span className="text-xs text-stone-500">{d.salt} {d.strength}</span>
                      {d.schedule !== "NONE" && <span className="badge ml-1 bg-amber-100 text-amber-800">{d.schedule}</span>}</span>
                    <span className="whitespace-nowrap text-xs">{d.inStock ? `${d.inStock} in stock · ${formatINR(d.mrpPaise ?? 0)}` : "Out of stock"}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {lines.map((l, i) => (
          <div key={i} className="card space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div><div className="font-medium">{l.p.name}</div>
                <div className="text-xs" style={{ color: "var(--muted)" }}>{l.p.salt} {l.p.strength} · pack of {l.p.packSize} · MRP {formatINR(l.p.mrpPaise ?? 0)} · GST {l.p.gstRate}% · {l.p.inStock} units in stock</div>
              </div>
              <button className="text-sm text-red-600" onClick={() => setLines(lines.filter((_, k) => k !== i))}>Remove</button>
            </div>
            <div className="grid grid-cols-4 items-end gap-2">
              <div><label className="label">Packs</label><input type="number" min="0" className="input" value={l.packs} onChange={(e) => set(i, { packs: e.target.value })} /></div>
              <div><label className="label">Loose</label><input type="number" min="0" className="input" value={l.loose} onChange={(e) => set(i, { loose: e.target.value })} /></div>
              <div><label className="label">Disc %</label><input type="number" min="0" max="100" className="input" value={l.disc} onChange={(e) => set(i, { disc: e.target.value })} /></div>
              <div className="text-right text-sm font-medium">{quotes[i].parts ? formatINR(quotes[i].parts!.reduce((a, c) => a + c.totalPaise, 0)) : "—"}</div>
            </div>
            {quotes[i].problem && <p role="alert" className="text-xs text-red-600">{quotes[i].problem}</p>}
            {(quotes[i].parts?.length ?? 0) > 1 && new Set(l.p.batches?.map((b) => b.mrpPaise)).size > 1 && <p className="text-xs text-amber-800">Batches have different MRPs. Each is charged at its own.</p>}
            <button type="button" className="text-xs underline" onClick={() => showAlts(i)}>Show alternatives (same composition, in stock)</button>
            {l.alts && (l.alts.length === 0 ? <p className="text-xs" style={{ color: "var(--muted)" }}>No in-stock alternatives.</p> : (
              <ul className="divide-y rounded-lg border text-sm">
                {l.alts.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                    <span>{a.name} <span className="text-xs text-stone-500">{a.manufacturer} · {a.inStock} in stock · {formatINR(a.mrpPaise ?? 0)}</span></span>
                    <button className="btn-ghost" onClick={() => setLines((ls) => swapProduct(ls, i, a))}>Use</button>
                  </li>
                ))}
              </ul>
            ))}
          </div>
        ))}
        {!lines.length && <p className="text-sm" style={{ color: "var(--muted)" }}>Search above to add medicines. Batches are picked by earliest expiry automatically.</p>}
      </div>

      <aside className="space-y-3">
        <div className="card space-y-2">
          <div className="text-sm font-medium">Customer</div>
          <input className="input" placeholder="Name" value={cust.name} onChange={(e) => setCust({ ...cust, name: e.target.value })} />
          <input className="input" placeholder="Phone" inputMode="tel" value={cust.phone} onChange={(e) => setCust({ ...cust, phone: e.target.value })} />
          {rx && (<>
            <div className="text-xs font-medium text-amber-800">Schedule H/H1 item in bill: doctor required</div>
            <input className="input" placeholder="Patient name (if different)" value={cust.patient} onChange={(e) => setCust({ ...cust, patient: e.target.value })} />
            <input className="input" placeholder="Doctor name" value={cust.doctor} onChange={(e) => setCust({ ...cust, doctor: e.target.value })} />
            <input className="input" placeholder="Doctor reg. no." value={cust.reg} onChange={(e) => setCust({ ...cust, reg: e.target.value })} />
            {h1 && <input className="input" aria-label="Doctor address" placeholder="Doctor address (needed for H1/X)" value={cust.address} onChange={(e) => setCust({ ...cust, address: e.target.value })} />}
          </>)}
        </div>
        <div className="card space-y-2">
          <div className="grid grid-cols-4 gap-1">
            {(["CASH", "UPI", "CARD", "CREDIT"] as const).map((m) => (
              <button key={m} type="button" onClick={() => setPayMode(m)} className={payMode === m ? "btn" : "btn-ghost"}>{m[0] + m.slice(1).toLowerCase()}</button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={inter} onChange={(e) => setInter(e.target.checked)} /> Inter-state sale (IGST)</label>
          {inter && <input className="input" aria-label="Customer state code" placeholder="Customer state code (e.g. 29)" inputMode="numeric" value={cust.state} onChange={(e) => setCust({ ...cust, state: e.target.value })} />}
          <input className="input" aria-label="Customer GSTIN" placeholder="Customer GSTIN (business buyers only)" value={cust.gstin} onChange={(e) => setCust({ ...cust, gstin: e.target.value })} />
          <dl className="space-y-1 text-sm">
            <div className="flex justify-between"><dt>Taxable</dt><dd>{formatINR(totals.subtotalPaise)}</dd></div>
            {inter ? <div className="flex justify-between"><dt>IGST</dt><dd>{formatINR(totals.igstPaise)}</dd></div> : (<>
              <div className="flex justify-between"><dt>CGST</dt><dd>{formatINR(totals.cgstPaise)}</dd></div>
              <div className="flex justify-between"><dt>SGST</dt><dd>{formatINR(totals.sgstPaise)}</dd></div></>)}
            <div className="flex justify-between"><dt>Round off</dt><dd>{formatINR(totals.roundOffPaise)}</dd></div>
            <div className="flex justify-between border-t pt-2 text-lg font-semibold"><dt>Total</dt><dd>{formatINR(totals.totalPaise)}</dd></div>
          </dl>
          {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
          {savedId && (<div className="flex gap-2"><a className="btn-ghost" href={`/sales/${savedId}`}>Open saved bill</a><button type="button" className="btn-ghost" onClick={startNewBill}>Start new bill</button></div>)}
          <button className="btn w-full py-3" disabled={busy || !lines.length || blocked || (!!draft && !reviewed)} onClick={save}>{busy ? "Saving…" : "Save & print"}</button>
        </div>
      </aside>
    </div>
  );
}
