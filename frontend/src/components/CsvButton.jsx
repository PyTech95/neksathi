// "Download CSV" for an admin list (the file needs the login token, so a plain link cannot be used).
import { useState } from "react";
import api from "@/lib/api";
import { downloadCsv } from "@/lib/money";
import { FileDown } from "lucide-react";

export default function CsvButton({ url, filename, label = "Download CSV", testid = "csv-download" }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { await downloadCsv(api, url, filename); }
    catch { window.alert("Could not make the file. Try again."); }
    finally { setBusy(false); }
  };
  return <button type="button" className="btn btn-ghost btn-sm" onClick={go} disabled={busy} data-testid={testid}><FileDown size={14} /> {busy ? "Preparing…" : label}</button>;
}
