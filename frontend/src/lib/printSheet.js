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
