"use client";
import { useEffect, useRef, useState } from "react";
import { createCooldown, normaliseCode } from "@/lib/barcode";

function cameraError(e: unknown) {
  const name = (e as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Camera permission was denied. Allow the camera for this site in your browser settings, then try again.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No camera was found on this device.";
  if (name === "NotReadableError") return "The camera is in use by another app. Close it and try again.";
  return "Could not start the camera. Type the barcode or use a USB scanner instead.";
}

/** Live camera barcode reader. The camera is released when this is removed from the page. */
export default function CameraScanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");
  const latest = useRef(onCode);
  latest.current = onCode;

  useEffect(() => {
    let closed = false;
    let controls: { stop(): void } | undefined;
    const fresh = createCooldown();
    (async () => {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setError("The camera works only on a secure (https://) address or on localhost. Open the app that way, or type the barcode.");
        return;
      }
      try {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        if (closed) return;
        const c = await new BrowserMultiFormatReader().decodeFromConstraints(
          { video: { facingMode: { ideal: "environment" } } },
          video.current!,
          (result) => {
            if (!result || closed) return;
            const text = result.getText();
            if (fresh(normaliseCode(text) ?? text)) latest.current(text);
          },
        );
        if (closed) c.stop(); // closed while the camera was still starting
        else controls = c;
      } catch (e) {
        if (!closed) setError(cameraError(e));
      }
    })();
    return () => { closed = true; controls?.stop(); };
  }, []);

  return (
    <div className="space-y-2">
      {error
        ? <p role="alert" className="text-sm text-red-600">{error}</p>
        : <video ref={video} className="max-h-64 w-full rounded-lg bg-black object-cover" muted playsInline />}
      <button type="button" className="btn-ghost" onClick={onClose}>Close camera</button>
    </div>
  );
}
