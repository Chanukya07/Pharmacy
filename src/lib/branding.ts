import { UserError } from "./errors";

const MAX_LOGO = 200 * 1024;

/** Accepts only real PNG or JPEG files (checked by content, not name) and returns a data URL. */
export function logoDataUrl(bytes: Buffer): string {
  if (bytes.length > MAX_LOGO) throw new UserError("Logo must be under 200 KB");
  const png = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const jpg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!png && !jpg) throw new UserError("Logo must be a PNG or JPEG image");
  return `data:image/${png ? "png" : "jpeg"};base64,${bytes.toString("base64")}`;
}

export const isUpiId = (v: string) => /^[\w.\-]{2,}@[a-zA-Z][\w]{1,}$/.test(v);

export function upiLink(o: { upiId: string; payee: string; amountPaise: number; note: string }) {
  const e = encodeURIComponent;
  return `upi://pay?pa=${e(o.upiId).replace("%40", "@")}&pn=${e(o.payee)}&am=${(o.amountPaise / 100).toFixed(2)}&cu=INR&tn=${e(o.note)}`;
}
