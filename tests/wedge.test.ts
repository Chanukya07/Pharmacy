import { describe, it, expect } from "vitest";
import { createWedge } from "@/lib/wedge";

function setup() {
  const scans: string[] = [];
  const restored: [unknown, string][] = [];
  const feed = createWedge({ onScan: (c) => scans.push(c), restore: (t, v) => restored.push([t, v]) });
  let time = 1000;
  const press = (key: string, gap: number, target: unknown = null, extra = {}) => {
    let prevented = false;
    time += gap;
    feed({ key, timeStamp: time, target, preventDefault: () => { prevented = true; }, stopPropagation: () => {}, ...extra });
    return prevented;
  };
  const type = (text: string, gap: number, target: unknown = null) => [...text].forEach((c) => press(c, gap, target));
  return { scans, restored, press, type };
}

describe("USB scanner listener", () => {
  it("reads a fast burst ending in Enter and stops the Enter acting on the page", () => {
    const w = setup();
    w.type("8901234567890", 8);
    expect(w.press("Enter", 8)).toBe(true);
    expect(w.scans).toEqual(["8901234567890"]);
  });
  it("leaves a person's typing alone", () => {
    const w = setup();
    w.type("Ramesh Kumar", 120, { value: "" });
    expect(w.press("Enter", 120)).toBe(false);
    w.type("123456", 90);
    w.press("Enter", 90);
    expect(w.scans).toEqual([]);
    expect(w.restored).toEqual([]);
  });
  it("puts back the field the scanner typed into", () => {
    const w = setup();
    const qty = { value: "2" };
    for (const c of "8901234567890") { w.press(c, 8, qty); qty.value += c; }
    w.press("Enter", 8, qty);
    expect(w.restored).toEqual([[qty, "2"]]);
  });
  it("starts afresh after a pause, so earlier typing is not part of the code", () => {
    const w = setup();
    w.type("ab", 150);
    w.press("8", 200);
    w.type("901234", 5);
    w.press("Enter", 5);
    expect(w.scans).toEqual(["8901234"]);
  });
  it("ignores short bursts, held keys and shortcuts", () => {
    const w = setup();
    w.type("abc", 5); w.press("Enter", 5);
    for (let i = 0; i < 12; i++) w.press("a", 30, null, { repeat: i > 0 });
    w.press("Enter", 30);
    w.type("abcd", 5); w.press("v", 5, null, { ctrlKey: true }); w.type("ef", 5); w.press("Enter", 5);
    expect(w.scans).toEqual([]);
  });
  it("keeps Shift and the GS1 separator inside a code", () => {
    const w = setup();
    w.type("AB", 5); w.press("Shift", 5); w.type("CD", 5); w.press("]", 5, null, { ctrlKey: true }); w.type("12", 5);
    w.press("Enter", 70);
    expect(w.scans).toEqual(["ABCD\x1d12"]);
  });
});
