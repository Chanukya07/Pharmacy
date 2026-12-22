import { describe, it, expect } from "vitest";
import { isUpiId, logoDataUrl, upiLink } from "@/lib/branding";

describe("UPI", () => {
  it("builds a payment link with the amount in rupees", () => {
    expect(upiLink({ upiId: "shop@okbank", payee: "A & B Medicals", amountPaise: 14050, note: "INV-1" }))
      .toBe("upi://pay?pa=shop@okbank&pn=A%20%26%20B%20Medicals&am=140.50&cu=INR&tn=INV-1");
  });
  it("validates the ID shape", () => {
    expect(isUpiId("ravi.stores@upi")).toBe(true);
    expect(isUpiId("not-an-id")).toBe(false);
    expect(isUpiId("a@b&am=1")).toBe(false);
  });
});

describe("logo", () => {
  it("accepts PNG and JPEG by content only", () => {
    expect(logoDataUrl(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toMatch(/^data:image\/png/);
    expect(logoDataUrl(Buffer.from([0xff, 0xd8, 0xff, 0]))).toMatch(/^data:image\/jpeg/);
    expect(() => logoDataUrl(Buffer.from("<svg/>"))).toThrow("PNG or JPEG");
    expect(() => logoDataUrl(Buffer.alloc(300 * 1024))).toThrow("200 KB");
  });
});
