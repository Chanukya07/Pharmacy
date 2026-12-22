"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { readRx } from "./actions";
import { DRAFT_KEY, type BillDraft } from "@/lib/draft";
import { formatINR } from "@/lib/gst";
import { billUnits, conflicts, type MatchedLine } from "@/lib/rx/match";
import type { Prescription } from "@/lib/rx/read";
import type { DrugInfo } from "@/lib/drug/types";

const MAX_SIDE = 2000;

/** Re-encodes the photo as a smaller JPEG in the browser (also drops camera metadata such as location). */
async function shrink(file: File): Promise<Blob> {
  const img = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  img.close();
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("encode"))), "image/jpeg", 0.85));
}

type Row = MatchedLine & { suggested?: string; include: boolean; units: string; typed: boolean; confirmed: boolean };

const unitsFor = (m: MatchedLine, p: DrugInfo | null) => (p ? String(billUnits(m.rx, p.packSize) ?? "") : "");

export default function Review() {
  const router = useRouter();
  const [rx, setRx] = useState<Prescription | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [who, setWho] = useState({ patientName: "", doctorName: "", doctorRegNo: "" });
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setErr(""); setRx(null); setRows([]); setPreview(""); setBusy(true);
    try {
      let photo: Blob;
      try {
        photo = await shrink(file);
      } catch {
        setErr("This file could not be opened as a photo. Use a JPEG, PNG or WebP image.");
        return;
      }
      setPreview(URL.createObjectURL(photo));
      const fd = new FormData();
      fd.set("photo", photo, "rx.jpg");
      const res = await readRx(fd);
      if (!res.rx) { setErr(res.error ?? "The prescription could not be read."); return; }
      setRx(res.rx);
      setWho(res.rx);
      setRows(res.rx.lines.map((m) => ({ ...m, suggested: m.product?.id, include: !!m.product, units: unitsFor(m, m.product), typed: false, confirmed: false })));
    } catch {
      setErr("Something went wrong. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const choose = (i: number, p: DrugInfo | null) => setRows((rs) => rs.map((r, k) => (k !== i ? r : {
    ...r, product: p, include: !!p, confirmed: false, units: r.typed ? r.units : unitsFor(r, p),
    candidates: p && !r.candidates.some((c) => c.id === p.id) ? [p, ...r.candidates] : r.candidates,
  })));

  const chosen = rows.filter((r) => r.include && r.product);
  const unconfirmed = chosen.some((r) => !r.confirmed && conflicts(r.rx, r.product!, r.expectedSalt).length);
  const badUnits = chosen.some((r) => r.units !== "" && !(Number.isInteger(Number(r.units)) && Number(r.units) > 0));

  function send() {
    const warnings = [...rx!.warnings];
    for (const r of rows) {
      const label = r.rx.asWritten || r.rx.name || r.rx.genericName;
      if (!r.include || !r.product) { warnings.push(`Not added to bill: ${label}`); continue; }
      const found = conflicts(r.rx, r.product, r.expectedSalt);
      if (found.length) warnings.push(`${r.product.name}: ${found.join("; ")} (confirmed on review)`);
      if (!r.units) warnings.push(`Enter the quantity for ${r.product.name}: "${label}"`);
      if (r.rx.unclear) warnings.push(`${r.product.name}: handwriting was unclear: "${label}"`);
      if (!r.product.inStock) warnings.push(`${r.product.name} is out of stock`);
    }
    const ids = chosen.map((r) => r.product!.id);
    for (const r of chosen.filter((r, i) => ids.indexOf(r.product!.id) !== i)) warnings.push(`${r.product!.name} is on the prescription more than once: check the total quantity`);
    const draft: BillDraft = {
      source: "prescription",
      lines: chosen.map((r) => ({ product: r.product!, units: Number(r.units || 0) })),
      patientName: who.patientName.trim() || undefined,
      doctorName: who.doctorName.trim() || undefined,
      doctorRegNo: who.doctorRegNo.trim() || undefined,
      warnings,
    };
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    router.push("/billing");
  }

  return (
    <div className="space-y-3">
      <div className="card space-y-2">
        <label className="label" htmlFor="rx-photo">Upload or take a photo of the prescription</label>
        <input id="rx-photo" type="file" accept="image/*" capture="environment" className="input" disabled={busy} onChange={pick} />
        <p className="text-xs" style={{ color: "var(--muted)" }}>
          The photo is sent to Anthropic to be read. This app does not save it. Nothing is billed until you review and save the bill.
        </p>
        {busy && <p className="text-sm" role="status">Reading the prescription…</p>}
        {err && <p className="text-sm text-red-600" role="alert">{err}</p>}
      </div>

      {preview && (
        <details className="card" open>
          <summary className="cursor-pointer text-sm font-medium">Photo</summary>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={preview} alt="The prescription you chose" className="mt-2 max-h-[70vh] w-full object-contain" />
        </details>
      )}

      {rx && (<>
        {rx.warnings.map((w) => <p key={w} className="text-sm text-amber-800">• {w}</p>)}
        {rows.map((r, i) => <Line key={i} r={r} set={(patch) => set(i, patch)} choose={(p) => choose(i, p)} />)}

        <div className="card grid gap-2 sm:grid-cols-3">
          {([["patientName", "Patient name"], ["doctorName", "Doctor name"], ["doctorRegNo", "Doctor reg. no."]] as const).map(([k, label]) => (
            <div key={k}><label className="label">{label}</label><input className="input" value={who[k]} onChange={(e) => setWho({ ...who, [k]: e.target.value })} /></div>
          ))}
        </div>

        <div className="space-y-1">
          <button className="btn w-full py-3 disabled:opacity-50 sm:w-auto" disabled={!chosen.length || unconfirmed || badUnits} onClick={send}>Send to bill</button>
          {unconfirmed && <p className="text-sm text-red-600">Confirm or change the lines marked in red.</p>}
          {badUnits && <p className="text-sm text-red-600">Quantities must be whole numbers above zero.</p>}
        </div>
      </>)}
    </div>
  );
}

function Line({ r, set, choose }: { r: Row; set: (patch: Partial<Row>) => void; choose: (p: DrugInfo | null) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<DrugInfo[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    let live = true;
    const t = setTimeout(async () => {
      const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
      if (res.ok && live) setHits(await res.json());
    }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [q]);

  const p = r.product;
  const bad = p ? conflicts(r.rx, p, r.expectedSalt) : [];
  const badge = bad.length ? ["bg-red-100 text-red-800", "Does not match"]
    : !p ? ["bg-red-100 text-red-800", r.status === "unmatched" ? "Not found" : "Pick a product"]
    : p.id === r.suggested && r.status === "matched" ? ["bg-emerald-100 text-emerald-800", "Matched"]
    : ["bg-amber-100 text-amber-800", "Check"];
  // Strength, composition and form notes are shown live for the product now selected.
  const notes = r.notes.filter((n) => n !== "Out of stock" && !(p && / differs:/.test(n)));
  const option = (d: DrugInfo) => `${d.name} · ${d.salt} ${d.strength} · ${d.inStock ? `${d.inStock} in stock` : "out of stock"}`;

  return (
    <div className={`card space-y-2 ${bad.length || !p ? "border-red-300" : ""}`} style={bad.length || !p ? { borderColor: "#fca5a5" } : undefined}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-medium">{r.rx.name || r.rx.genericName} {r.rx.strength}</div>
          <div className="text-xs" style={{ color: "var(--muted)" }}>Written: {r.rx.asWritten || "—"}</div>
        </div>
        <span className={`badge whitespace-nowrap ${badge[0]}`}>{badge[1]}</span>
      </div>
      {notes.map((n) => <p key={n} className="text-xs text-amber-800">• {n}</p>)}

      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_140px]">
        <div>
          <label className="label">Product</label>
          <select className="input" value={p?.id ?? ""} onChange={(e) => choose(r.candidates.find((c) => c.id === e.target.value) ?? null)}>
            <option value="">— leave off the bill —</option>
            {r.candidates.map((c) => <option key={c.id} value={c.id}>{option(c)}</option>)}
          </select>
        </div>
        <div className="relative">
          <label className="label">Search another</label>
          <input className="input" placeholder="Name or salt…" value={q} onChange={(e) => setQ(e.target.value)} />
          {hits.length > 0 && (
            <ul className="absolute z-10 mt-1 max-h-60 w-full overflow-auto rounded-lg border bg-white shadow-lg">
              {hits.map((d) => (
                <li key={d.id}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-stone-50" onClick={() => { choose(d); setQ(""); setHits([]); }}>{option(d)}</button></li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <label className="label">Quantity (units)</label>
          <input type="number" min="1" className="input" value={r.units} placeholder="Enter" disabled={!p} onChange={(e) => set({ units: e.target.value, typed: true })} />
        </div>
      </div>

      {p && (<>
        <p className="text-xs" style={{ color: "var(--muted)" }}>
          {p.salt} {p.strength} · pack of {p.packSize}{p.mrpPaise ? ` · MRP ${formatINR(p.mrpPaise)}` : ""}
          {p.schedule !== "NONE" && <span className="badge ml-1 bg-amber-100 text-amber-800">{p.schedule}</span>}
        </p>
        {!r.units && <p className="text-xs text-amber-800">Quantity is not clear on the paper: enter it here or on the bill.</p>}
        {!p.inStock && <p className="text-xs text-red-600">Out of stock.</p>}
        {!p.inStock && r.alternatives.map((a) => (
          <div key={a.id} className="flex items-center justify-between gap-2 text-sm">
            <span>In stock, same composition: {a.name} ({a.strength}, {a.inStock} units)</span>
            <button type="button" className="btn-ghost" onClick={() => choose(a)}>Use</button>
          </div>
        ))}
        {bad.map((b) => <p key={b} className="text-sm text-red-600">{b}</p>)}
        {bad.length > 0 && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={r.confirmed} onChange={(e) => set({ confirmed: e.target.checked })} /> I have checked this and want this product</label>
        )}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={r.include} onChange={(e) => set({ include: e.target.checked })} /> Add to bill</label>
      </>)}
    </div>
  );
}
