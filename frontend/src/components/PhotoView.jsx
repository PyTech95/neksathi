import { useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

// A captured photo shown WHOLE (never cropped): the full picture fits the width,
// keeps its own shape, and a tap opens it full screen. Used for SOS selfies,
// scan photos and intruder captures.
// `height` gives every photo the same box (a grid of cards stays level); the
// whole picture still fits inside it.
export default function PhotoView({ src, alt = "Photo", testid = "photo", badge = "", maxHeight = 460, height, border }) {
  const [open, setOpen] = useState(false);
  if (!src) return null;
  return (
    <>
      <button type="button" className="photo-view" onClick={() => setOpen(true)} aria-label={`${alt}: open full screen`}
        data-testid={testid} style={border ? { borderColor: border } : undefined}>
        <img src={src} alt={alt} style={height ? { height } : { maxHeight }} />
        {badge && <span className="photo-view-badge">{badge}</span>}
      </button>
      {open && createPortal(
        <div className="photo-full" role="dialog" aria-modal="true" aria-label={alt} onClick={() => setOpen(false)} data-testid={`${testid}-full`}>
          <img src={src} alt={alt} />
          <button type="button" className="photo-full-x" aria-label="Close" onClick={() => setOpen(false)}><X size={22} /></button>
        </div>,
        document.body,
      )}
    </>
  );
}
