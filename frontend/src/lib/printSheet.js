// Open the printable QR sticker sheet of one batch. The sheet opens in a new
// tab, which cannot send the login, so a short-lived ticket is fetched first.
// The tab is opened at once (inside the click) so the browser does not block it.
import api, { API } from "@/lib/api";

export async function openStickerSheet(batchId) {
  const tab = window.open("", "_blank");
  try {
    const { ticket } = (await api.post(`/admin/qr/batch/${batchId}/print-ticket`)).data;
    const url = `${API}/admin/qr/batch/${batchId}/stickers.html?variant=neon&per_row=3&ticket=${encodeURIComponent(ticket)}`;
    if (tab) tab.location = url; else window.location.assign(url);
  } catch (e) {
    if (tab) tab.close();
    window.alert(e?.response?.data?.detail || "Could not open the print sheet. Please try again.");
  }
}

// Open one print file of a print job (packets and boxes): the sticker sheet of a
// box, the box labels or the job slip. A sticker file that was already taken out
// is opened again only after the admin agrees: printing it twice gives duplicate
// stickers. `body` = { kind: "stickers" | "labels" | "slip", box_no?, serials? }.
export async function openJobFile(jobId, body) {
  const tab = window.open("", "_blank");
  try {
    const r = (await api.post(`/admin/qr/print-jobs/${jobId}/print-ticket`, body)).data;
    if (body.kind === "stickers" && !body.serials && r.taken_before > 0) {
      const when = r.last_taken?.at ? new Date(r.last_taken.at).toLocaleString() : "earlier";
      const ok = window.confirm(`These stickers were already taken out for printing on ${when}${r.last_taken?.by_name ? ` by ${r.last_taken.by_name}` : ""}.\n\nPrinting the same file twice makes duplicate stickers. Open it again?`);
      if (!ok) { if (tab) tab.close(); return false; }
    }
    const url = `${API}/admin/qr/print-jobs/${jobId}/print.html?ticket=${encodeURIComponent(r.ticket)}`;
    if (tab) tab.location = url; else window.location.assign(url);
    return true;
  } catch (e) {
    if (tab) tab.close();
    window.alert(e?.response?.data?.detail || "Could not open the print file. Please try again.");
    return false;
  }
}

