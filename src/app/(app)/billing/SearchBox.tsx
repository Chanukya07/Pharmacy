"use client";
import { useEffect, useRef, useState } from "react";
import { formatINR } from "@/lib/gst";
import { splitUnits } from "@/lib/stock";
import type { DrugInfo } from "@/lib/drug/types";

const expiry = (iso?: string) => (iso ? `${iso.slice(5, 7)}/${iso.slice(2, 4)}` : "");
const stock = (d: DrugInfo) => {
  const s = splitUnits(d.inStock ?? 0, d.packSize);
  return d.inStock ? [s.packs && `${s.packs} pk`, s.loose && `${s.loose} loose`].filter(Boolean).join(" + ") : "Out of stock";
};

/** Keyboard search: type, move with the arrows, Enter adds. F2 comes back here from anywhere. */
export default function SearchBox({ onPick }: { onPick: (d: DrugInfo) => void }) {
  const [q, setQ] = useState("");
  const [result, setResult] = useState<{ q: string; hits: DrugInfo[] }>({ q: "", hits: [] });
  const [at, setAt] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  // Only results for what is in the box now, so Enter can never add an older match.
  const hits = result.q === q.trim() ? result.hits : [];
  const current = hits[at];

  useEffect(() => {
    const f2 = (e: KeyboardEvent) => { if (e.key === "F2") { e.preventDefault(); box.current?.focus(); box.current?.select(); } };
    window.addEventListener("keydown", f2);
    return () => window.removeEventListener("keydown", f2);
  }, []);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) return;
    const stop = new AbortController();
    const t = setTimeout(async () => {
      try {
        const found: DrugInfo[] = await (await fetch(`/api/search?q=${encodeURIComponent(text)}`, { signal: stop.signal })).json();
        setResult({ q: text, hits: found });
        setAt(Math.max(0, found.findIndex((d) => d.inStock)));
      } catch { /* replaced by a newer search, or offline */ }
    }, 150);
    return () => { clearTimeout(t); stop.abort(); };
  }, [q]);

  useEffect(() => { list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [at, result]);

  function pick(d: DrugInfo) {
    if (!d.inStock) return;
    onPick(d);
    setQ("");
    box.current?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(i + 1, hits.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); if (current) pick(current); }
    else if (e.key === "Escape") setQ("");
  }

  return (
    <div className="relative">
      <input ref={box} className="input py-3 text-base" autoFocus autoComplete="off" role="combobox" aria-expanded={hits.length > 0} aria-controls="medicine-hits"
        aria-label="Search medicine" placeholder="Search name, salt or company (F2)" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKeyDown} />
      {q.trim().length >= 2 && result.q === q.trim() && !hits.length && <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>No medicine found.</p>}
      {hits.length > 0 && (
        <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border bg-white shadow-lg">
          <ul ref={list} id="medicine-hits" role="listbox" className="max-h-72 overflow-auto">
            {hits.map((d, i) => (
              <li key={d.id} role="option" aria-selected={i === at} aria-disabled={!d.inStock} onMouseEnter={() => setAt(i)} onClick={() => pick(d)}
                className={`cursor-pointer border-b px-3 py-2 text-sm ${i === at ? "bg-emerald-50" : ""} ${d.inStock ? "" : "opacity-50"}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <span><span className="font-medium">{d.name}</span>{d.schedule !== "NONE" && <span className="badge ml-1 bg-amber-100 text-amber-800">{d.schedule}</span>}</span>
                  <span className="whitespace-nowrap font-medium">{d.inStock ? formatINR(d.mrpPaise ?? 0) : ""}</span>
                </div>
                <div className="flex justify-between gap-2 text-xs text-stone-500">
                  <span>{[`${d.salt} ${d.strength}`.trim(), d.manufacturer, `pack ${d.packSize}`].filter(Boolean).join(" · ")}</span>
                  <span className="whitespace-nowrap">{stock(d)}{d.batches?.[0]?.expiry ? ` · exp ${expiry(d.batches[0].expiry)}` : ""}</span>
                </div>
              </li>
            ))}
          </ul>
          {current && (
            <div className="bg-stone-50 px-3 py-2 text-xs" aria-live="polite">
              {current.batches?.length
                ? current.batches.map((b) => <div key={b.batchNo}>Batch {b.batchNo} · exp {expiry(b.expiry)} · {b.qty} units · MRP {formatINR(b.mrpPaise)}</div>)
                : "No sellable batch."}
              <div className="mt-1" style={{ color: "var(--muted)" }}>↑ ↓ move · Enter add · Esc clear</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
