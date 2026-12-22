"use client";
import { useRef, useState } from "react";
import { scanCode } from "../barcodes/actions";
import CameraScanner from "@/components/CameraScanner";
import BarcodeLinkForm from "@/components/BarcodeLinkForm";
import { batchesUsed, stockProblem, type ScanBatch } from "@/lib/barcode";
import { lineUnits, type CartLine } from "@/lib/cart";
import { useWedge } from "@/lib/useWedge";
import { fmtDate } from "@/lib/time";
import type { DrugInfo } from "@/lib/drug/types";

/** Barcode entry on the bill screen. Calls onItem with the product and the base units one scan adds. */
export default function BarcodeInput({ lines, onItem }: { lines: CartLine[]; onItem: (product: DrugInfo, units: number) => void }) {
  const [code, setCode] = useState("");
  const [camera, setCamera] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [unknown, setUnknown] = useState("");
  const [scanned, setScanned] = useState<Record<string, { name: string; batches: ScanBatch[] }>>({});
  const queue = useRef(Promise.resolve());
  // Read through refs: a scan finishes after later renders.
  const cart = useRef(lines);
  cart.current = lines;
  const add = useRef(onItem);
  add.current = onItem;

  const inCart = (id: string) => cart.current.filter((l) => l.p.id === id).reduce((a, l) => a + lineUnits(l), 0);

  async function handle(raw: string) {
    try {
      const { error, scan } = await scanCode(raw);
      if (!scan) return setMsg({ text: error ?? "Could not read that code", bad: true });
      if (scan.unknown) {
        setUnknown(scan.code);
        return setMsg({ text: `Barcode ${scan.code} is not linked yet. Choose the product below.`, bad: true });
      }
      setUnknown("");
      const { product, units, batches } = scan;
      const problem = stockProblem(product.name, batches, inCart(product.id), units);
      if (problem) return setMsg({ text: problem, bad: true });
      add.current(product, units);
      setScanned((s) => ({ ...s, [product.id]: { name: product.name, batches } }));
      setMsg({ text: `Added ${product.name}, ${units} unit${units === 1 ? "" : "s"}.` });
    } catch {
      setMsg({ text: `Could not check ${raw}. Check the connection and scan again.`, bad: true });
    }
  }
  // One at a time, so each stock check sees the scans before it.
  const scan = (raw: string) => {
    queue.current = queue.current.then(() => handle(raw));
  };
  useWedge(scan);

  const used = Object.entries(scanned)
    .map(([id, s]) => ({ id, name: s.name, batches: batchesUsed(s.batches, lines.filter((l) => l.p.id === id).reduce((a, l) => a + lineUnits(l), 0)) }))
    .filter((s) => s.batches.length);

  return (
    <div className="card space-y-2">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (code.trim()) scan(code); setCode(""); }}>
        <input data-barcode className="input" aria-label="Barcode" placeholder="Scan or type a barcode" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
        <button className="btn-ghost">Add</button>
        <button type="button" className="btn-ghost whitespace-nowrap" onClick={() => setCamera((c) => !c)}>Camera</button>
      </form>
      {camera && <CameraScanner onCode={scan} onClose={() => setCamera(false)} />}
      {msg && <p role={msg.bad ? "alert" : "status"} className={`text-sm ${msg.bad ? "text-red-600" : "text-emerald-700"}`}>{msg.text}</p>}
      {unknown && (
        <BarcodeLinkForm key={unknown} code={unknown} onLinked={(c) => { setUnknown(""); scan(c); }} onCancel={() => { setUnknown(""); setMsg(null); }} />
      )}
      {used.length > 0 && (
        <ul className="text-xs" style={{ color: "var(--muted)" }} aria-label="Batches that will be used">
          {used.map((s) => (
            <li key={s.id}>{s.name}: {s.batches.map((b) => `batch ${b.batchNo} (exp ${fmtDate(b.expiry)}) × ${b.take}`).join(", ")}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
