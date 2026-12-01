// One pop-up box for the admin and distributor screens: dark backdrop, a card
// that scrolls on a small phone, a title and a close button.
import { X } from "lucide-react";

export default function AdminModal({ title, sub, onClose, children, width = 520, testid = "modal" }) {
  return (
    <div className="nk-modal" onClick={onClose} data-testid={testid}>
      <div className="glass card-pad nk-modal-card" style={{ maxWidth: width }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 14 }}>
          <div>
            <h2 style={{ fontSize: 21, lineHeight: 1.25 }}>{title}</h2>
            {sub && <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>{sub}</p>}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" style={{ padding: 8, flex: "0 0 auto" }} onClick={onClose} aria-label="Close" data-testid={`${testid}-close`}><X size={16} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
