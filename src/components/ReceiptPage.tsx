"use client";
import { useEffect, useState } from "react";

/**
 * A roll printer has no fixed page length, and CSS has no "auto" length. So the receipt is measured
 * and the page made exactly that tall.
 */
export default function ReceiptPage({ width }: { width: string }) {
  const [height, setHeight] = useState(297);
  useEffect(() => {
    const el = document.getElementById("receipt");
    if (!el) return;
    const measure = () => setHeight(Math.ceil((el.offsetHeight * 25.4) / 96) + 8);
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    window.addEventListener("beforeprint", measure);
    return () => { watch.disconnect(); window.removeEventListener("beforeprint", measure); };
  }, [width]);
  return <style>{`@media print { @page { size: ${width} ${height}mm; margin: 2mm; } main { padding: 0 !important; margin: 0 !important; } .receipt { padding: 0 !important; } }`}</style>;
}
