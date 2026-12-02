// On the scan page's Emergency screen: what a person standing next to an
// accident needs at once. The 112 button, the owner's blood group (only if the
// owner chose to show it), and the Government's cashless treatment scheme.
import { Phone, Droplet, Info } from "lucide-react";
import { useT } from "@/lib/i18n";

export default function EmergencyHelp({ bloodGroup }) {
  const { t } = useT();
  return (
    <div className="glass" style={{ padding: 16, borderRadius: 16, marginTop: 14, border: "1px solid rgba(233,37,70,.45)" }} data-testid="emergency-help">
      <a href="tel:112" className="btn btn-block" style={{ minHeight: 58, fontSize: 18, fontWeight: 800, background: "#c1121f", color: "#fff", borderColor: "#c1121f" }} data-testid="call-112"><Phone size={20} /> {t("em.call112")}</a>
      {bloodGroup && <p style={{ display: "flex", gap: 8, alignItems: "center", margin: "12px 0 0", fontWeight: 800, fontSize: 16 }} data-testid="em-blood"><Droplet size={18} color="#e92546" /> {t("em.blood", { group: bloodGroup })}</p>}
      <p style={{ display: "flex", gap: 8, alignItems: "flex-start", margin: "12px 0 0", fontSize: 13.5, lineHeight: 1.5 }}><Info size={16} style={{ flex: "0 0 auto", marginTop: 2 }} /><span>{t("em.rahat")}</span></p>
      <p className="muted" style={{ margin: "8px 0 0 24px", fontSize: 12.5 }}>{t("em.law")}</p>
    </div>
  );
}
