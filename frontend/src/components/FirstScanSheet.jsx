// The first scans of a new sticker (just delivered, or just sold by a
// distributor): most likely it is the owner trying it. Ask once, in plain
// words. The owner gets the app (it opens if it is on the phone, else the Play
// Store); anyone else goes on to contact the owner with one tap.
import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Smartphone, PhoneCall, BellRing } from "lucide-react";
import api from "@/lib/api";
import { useT } from "@/lib/i18n";
import { openAppUrl } from "@/lib/appLink";

const isNative = () => { try { return Capacitor.isNativePlatform(); } catch { return false; } };

export default function FirstScanSheet({ kind = "qr", qrId, show }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(!!show && !isNative()); }, [show]);
  if (!open) return null;
  const answer = (mine) => { api.post(`/public/${kind}/${qrId}/first-scan`, { mine }).catch(() => {}); };
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="first-scan-h" data-testid="first-scan-sheet"
      style={{ position: "fixed", inset: 0, zIndex: 3000, background: "rgba(10,10,16,.62)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div className="glass card-pad fade-up" style={{ width: "100%", maxWidth: 480, margin: 0, padding: "22px 20px calc(20px + env(safe-area-inset-bottom, 0px))", borderRadius: "22px 22px 0 0", background: "var(--bg-2, #fff)", display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="brand-badge" style={{ width: 52, height: 52, borderRadius: 15, margin: "0 auto" }}><BellRing size={24} /></div>
        <h2 id="first-scan-h" className="center" style={{ fontSize: 22, margin: 0 }}>{t("fs.title")}</h2>
        <p className="center muted" style={{ margin: 0, fontSize: 14.5 }}>{t("fs.sub")}</p>
        <a className="btn btn-primary btn-block" href={openAppUrl("/dashboard")} onClick={() => answer(true)} data-testid="first-scan-mine" style={{ minHeight: 54, fontSize: 16 }}>
          <Smartphone size={18} /> {t("fs.mine")}
        </a>
        <button type="button" className="btn btn-ghost btn-block" onClick={() => { answer(false); setOpen(false); }} data-testid="first-scan-other" style={{ minHeight: 54, fontSize: 16 }}>
          <PhoneCall size={18} /> {t("fs.other")}
        </button>
        <p className="center muted" style={{ margin: 0, fontSize: 12.5 }}>{t("fs.note")}</p>
      </div>
    </div>
  );
}
