// On the scan page's Emergency screen: what a person standing next to an
// accident needs at once. The 112 button, the owner's blood group (only if the
// owner chose to show it), and the Government's cashless treatment scheme.
import { Phone, Droplet, Info } from "lucide-react";
import { useT } from "@/lib/i18n";

// `part`: "top" = the 112 button and the blood group (kept on the first
// screen), "notes" = the scheme and the law (below the buttons), or both.
export default function EmergencyHelp({ bloodGroup, part = "all" }) {
  const { t } = useT();
  const top = part !== "notes", notes = part !== "top";
  return (
    <div className="glass" style={{ padding: "10px 12px", borderRadius: 16, marginTop: 7, border: "1px solid rgba(233,37,70,.45)" }} data-testid={top ? "emergency-help" : "emergency-notes"}>
      {top && <a href="tel:112" className="btn btn-block" style={{ minHeight: 48, fontSize: 15.5, fontWeight: 800, padding: "8px 10px", background: "#c1121f", color: "#fff", borderColor: "#c1121f" }} data-testid="call-112"><Phone size={20} /> {t("em.call112")}</a>}
      {top && bloodGroup && <p style={{ display: "flex", gap: 8, alignItems: "center", margin: "8px 0 0", fontWeight: 800, fontSize: 15 }} data-testid="em-blood"><Droplet size={18} color="#e92546" /> {t("em.blood", { group: bloodGroup })}</p>}
      {notes && <p style={{ display: "flex", gap: 8, alignItems: "flex-start", margin: top ? "12px 0 0" : 0, fontSize: 13.5, lineHeight: 1.5 }}><Info size={16} style={{ flex: "0 0 auto", marginTop: 2 }} /><span>{t("em.rahat")}</span></p>}
      {notes && <p className="muted" style={{ margin: "8px 0 0 24px", fontSize: 12.5 }}>{t("em.law")}</p>}
    </div>
  );
}
