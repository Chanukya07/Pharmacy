// USB barcode scanners act as keyboards: they type the code very fast and press Enter.
// This tells such a burst apart from a person typing, wherever the focus is.

export type WedgeKey = {
  key: string; timeStamp: number; target: unknown;
  ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; repeat?: boolean;
  preventDefault(): void; stopPropagation(): void;
};

export function createWedge(opts: {
  onScan: (code: string) => void;
  /** Puts a field back to what it held before the scanner typed into it. */
  restore?: (target: unknown, value: string) => void;
  maxGapMs?: number;
  minLength?: number;
}) {
  const { onScan, restore, maxGapMs = 50, minLength = 6 } = opts;
  let buf = "", last = 0, target: unknown = null, before: string | undefined;
  const reset = () => { buf = ""; };

  return (e: WedgeKey) => {
    if (e.key === "Shift" || e.key === "CapsLock") return;
    const separator = e.ctrlKey && e.key === "]"; // how many scanners send the GS1 separator
    if (e.repeat || e.metaKey || ((e.ctrlKey || e.altKey) && !separator)) return reset();
    const gap = e.timeStamp - last;
    last = e.timeStamp;

    if (e.key === "Enter") {
      // Some scanners pause slightly before the Enter suffix.
      if (buf.length >= minLength && gap <= maxGapMs * 2 && e.target === target) {
        e.preventDefault(); // do not also press a focused button or submit a form
        e.stopPropagation();
        if (before !== undefined) restore?.(target, before);
        onScan(buf);
      }
      return reset();
    }
    if (e.key.length !== 1) return reset();
    if (separator) e.preventDefault();
    if (!buf || gap > maxGapMs || e.target !== target) {
      buf = "";
      target = e.target;
      const value = (e.target as { value?: unknown } | null)?.value;
      before = typeof value === "string" ? value : undefined; // keydown fires before the character lands
    }
    buf += separator ? "\x1d" : e.key;
  };
}
