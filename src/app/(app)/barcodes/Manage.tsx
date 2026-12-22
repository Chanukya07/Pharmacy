"use client";
import { useState } from "react";
import BarcodeLinkForm from "@/components/BarcodeLinkForm";
import CameraScanner from "@/components/CameraScanner";
import { normaliseCode } from "@/lib/barcode";
import { useWedge } from "@/lib/useWedge";
import { unlinkCode } from "./actions";

export function NewLink() {
  const [code, setCode] = useState("");
  const [camera, setCamera] = useState(false);
  const [done, setDone] = useState("");
  const scanned = (raw: string) => { setCode(normaliseCode(raw) ?? raw); setDone(""); };
  useWedge(scanned);
  return (
    <div className="card max-w-lg space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-medium">Link a barcode</div>
        <button type="button" className="btn-ghost" onClick={() => setCamera((c) => !c)}>Camera</button>
      </div>
      {camera && <CameraScanner onCode={(c) => { scanned(c); setCamera(false); }} onClose={() => setCamera(false)} />}
      <BarcodeLinkForm code={code} onCode={setCode} onLinked={(c) => { setDone(`Linked ${c}.`); setCode(""); }} />
      {done && <p role="status" className="text-sm text-emerald-700">{done}</p>}
    </div>
  );
}

export function Unlink({ code }: { code: string }) {
  return (
    <form action={unlinkCode.bind(null, code)} onSubmit={(e) => { if (!confirm(`Unlink barcode ${code}?`)) e.preventDefault(); }}>
      <button className="text-sm text-red-600 underline">Unlink</button>
    </form>
  );
}
