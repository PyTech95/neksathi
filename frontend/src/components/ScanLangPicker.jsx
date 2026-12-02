// The language choice on a scan page: English, Hindi and six more Indian
// languages. The extra languages cover the scan page only, so the choice is
// kept apart from the app's own English/Hindi setting.
import { useEffect } from "react";
import { Languages } from "lucide-react";
import { useT } from "@/lib/i18n";
import { SCAN_LANGS } from "@/lib/scanLangs";

const KEY = "ns_scan_lang";
const known = (id) => SCAN_LANGS.some((l) => l.id === id);

export default function ScanLangPicker() {
  const { lang, setLang, scanLang, setScanLang } = useT();
  useEffect(() => {
    let want = "";
    try { want = localStorage.getItem(KEY) || ""; } catch { /* fine */ }
    if (!want) {
      // The phone's own language, the first time (a Tamil phone opens in Tamil).
      try { const nav = (navigator.language || "").toLowerCase().slice(0, 2); if (known(nav) && !localStorage.getItem("nk_lang")) want = nav; } catch { /* fine */ }
    }
    if (known(want)) setScanLang(want);
    return () => setScanLang(null);
  }, [setScanLang]);
  const pick = (id) => {
    if (known(id)) { try { localStorage.setItem(KEY, id); } catch { /* fine */ } setScanLang(id); return; }
    try { localStorage.removeItem(KEY); } catch { /* fine */ }
    setLang(id);          // English or Hindi: also ends the extra language
  };
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "flex-end", margin: "0 0 10px", fontSize: 13, fontWeight: 700 }}>
      <Languages size={16} aria-hidden="true" />
      <select value={scanLang || lang} onChange={(e) => pick(e.target.value)} aria-label="Language / भाषा" data-testid="scan-lang"
        style={{ minHeight: 40, borderRadius: 10, padding: "6px 10px", background: "var(--bg-2)", color: "var(--text)", border: "1px solid var(--panel-brd)", fontWeight: 700, fontSize: 14 }}>
        <option value="en">English</option>
        <option value="hi">हिंदी</option>
        {SCAN_LANGS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
      </select>
    </label>
  );
}
