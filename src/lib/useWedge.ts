"use client";
import { useEffect, useRef } from "react";
import { createWedge } from "./wedge";

// React ignores a plain `el.value = x`; use the native setter and fire `input` so state follows.
function restore(target: unknown, value: string) {
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
  if (target.type === "checkbox" || target.type === "radio") return;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), "value")?.set?.call(target, value);
  target.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Listens for USB scanner input anywhere on the page. Fields marked data-barcode handle Enter themselves. */
export function useWedge(onScan: (code: string) => void) {
  const latest = useRef(onScan);
  latest.current = onScan;
  useEffect(() => {
    const feed = createWedge({ onScan: (c) => latest.current(c), restore });
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || (e.target as HTMLElement | null)?.dataset?.barcode !== undefined) return;
      feed(e);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}
