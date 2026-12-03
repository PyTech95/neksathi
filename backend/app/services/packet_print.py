"""Print files for a sticker print job: the sticker sheet (one strip = one
packet), the box labels and the job slip. Plain HTML that the press opens in a
browser and prints or saves as PDF, like the existing batch sticker sheet.
"""
from __future__ import annotations

from html import escape
from typing import Iterable, List

from app.services.sticker_html import _qr_data_uri

_CSS = """
  @page { size: A4; margin: 8mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; background: #F5F5F7; color: #111; }
  .toolbar { position: sticky; top: 0; z-index: 10; background: #0F0F1A; color: #F5F5F7; padding: 12px 20px; display: flex;
    align-items: center; justify-content: space-between; gap: 12px; border-bottom: 2px solid #e9254a; flex-wrap: wrap; }
  .toolbar h1 { margin: 0; font-size: 15px; font-weight: 800; }
  .toolbar p { margin: 2px 0 0; font-size: 12px; opacity: .8; }
  .toolbar button { background: linear-gradient(90deg,#b3122f,#e92546); color: #fff; border: 0; padding: 10px 22px; border-radius: 999px;
    font-weight: 800; font-size: 12px; cursor: pointer; }
  .page { padding: 6mm; }
  .mono { font-family: "SF Mono", Menlo, Consolas, monospace; letter-spacing: .5px; }
  @media print { .toolbar { display: none; } .page { padding: 0; } body { background: #fff; } }
"""

_SHEET_CSS = """
  .boxhead { page-break-before: always; break-before: page; border: 0.5mm solid #111; border-radius: 3mm; padding: 4mm 5mm; margin: 0 0 4mm;
    display: flex; justify-content: space-between; align-items: center; gap: 6mm; }
  .boxhead:first-of-type { page-break-before: auto; break-before: auto; }
  .boxhead b { font-size: 18px; }
  .boxhead span { font-size: 12px; }
  .pk { display: flex; align-items: center; gap: 4mm; padding: 3mm 0; border-bottom: 0.3mm dashed #888; page-break-inside: avoid; break-inside: avoid; flex-wrap: wrap; }
  .lab { width: 46mm; flex: 0 0 46mm; border: 0.4mm solid #111; border-radius: 2.5mm; padding: 2.5mm; text-align: center; background: #fff; }
  .lab .t { font-size: 9px; font-weight: 800; letter-spacing: 1px; text-transform: uppercase; }
  .lab img { width: 30mm; height: 30mm; display: block; margin: 1.5mm auto; }
  .lab .no { font-size: 12.5px; font-weight: 800; }
  .lab .sub { font-size: 9.5px; margin-top: 1mm; line-height: 1.3; }
  .st { width: 44mm; height: 66mm; flex: 0 0 44mm; display: block; border-radius: 2mm; }
"""

_LABEL_CSS = """
  .labels { display: grid; grid-template-columns: 1fr 1fr; gap: 6mm; }
  .bx { border: 0.6mm solid #111; border-radius: 4mm; padding: 5mm; background: #fff; page-break-inside: avoid; break-inside: avoid;
    display: flex; gap: 5mm; align-items: center; min-height: 62mm; }
  .bx img { width: 46mm; height: 46mm; flex: 0 0 46mm; }
  .bx .brand { font-size: 11px; font-weight: 800; letter-spacing: 1.5px; text-transform: uppercase; color: #b3122f; }
  .bx .no { font-size: 24px; font-weight: 900; margin: 1mm 0; }
  .bx .ln { font-size: 12px; line-height: 1.45; }
  .bx .warn { font-size: 10.5px; margin-top: 2mm; font-weight: 700; }
"""

_SLIP_CSS = """
  .slip { background: #fff; border: 0.4mm solid #111; border-radius: 3mm; padding: 7mm; max-width: 190mm; margin: 0 auto; }
  .slip h2 { margin: 0 0 1mm; font-size: 20px; }
  .slip table { width: 100%; border-collapse: collapse; margin-top: 4mm; font-size: 12.5px; }
  .slip th, .slip td { border: 0.3mm solid #444; padding: 2mm 2.5mm; text-align: left; }
  .slip ol { margin: 3mm 0 0; padding-left: 5mm; font-size: 13px; line-height: 1.55; }
  .slip .sign { display: flex; gap: 10mm; margin-top: 10mm; font-size: 12px; }
  .slip .sign div { flex: 1; border-top: 0.3mm solid #111; padding-top: 1.5mm; }
"""


def _page(title: str, sub: str, css: str, body: str) -> str:
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>{escape(title)}</title>
<style>{_CSS}{css}</style>
</head>
<body>
  <div class="toolbar">
    <div><h1>{escape(title)}</h1><p>{escape(sub)}</p></div>
    <button onclick="window.print()">Print / Save as PDF</button>
  </div>
  <div class="page">
{body}
  </div>
</body>
</html>
"""


_GRID_CSS = """
  .top { border: 0.6mm solid #111; border-radius: 4mm; padding: 5mm; background: #fff; display: flex; gap: 6mm; align-items: center;
    margin: 0 0 5mm; page-break-inside: avoid; break-inside: avoid; }
  .top img { width: 44mm; height: 44mm; flex: 0 0 44mm; }
  .top .brand { font-size: 11px; font-weight: 800; letter-spacing: 1.5px; text-transform: uppercase; color: #b3122f; }
  .top .no { font-size: 26px; font-weight: 900; margin: 1mm 0; }
  .top .ln { font-size: 12.5px; line-height: 1.5; }
  .top .how { font-size: 11px; margin-top: 2mm; font-weight: 700; }
  .next { font-size: 12px; margin: 0 0 3mm; font-weight: 700; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 3mm; }
  .grid img { width: 100%; display: block; border-radius: 2mm; page-break-inside: avoid; break-inside: avoid; }
"""


def build_sticker_sheet(job: dict, box: dict, stickers: List[dict], base_url: str, sheet: int = 1, sheets: int = 1) -> str:
    """The print file of one box when every sticker has its own QR: the box's
    label on top (it goes on the outside of the box), then the stickers, four in
    a row. Nothing readable is printed on a sticker. ``stickers`` carry `image`
    (a data URI of the finished sticker)."""
    n = len(stickers)
    total = int(box.get("count") or n)
    what = product_text(box.get("product_type") or job.get("product_type"), box.get("product_subtype") or job.get("product_subtype"))
    if sheet <= 1:
        url = f'{base_url}/admin/qr?box={box["box_no"]}'
        head = (f'<div class="top"><img src="{_qr_data_uri(url)}" alt=""/><div>'
                f'<div class="brand">Nek Sathi · box label</div><div class="no mono">{escape(box["box_no"])}</div>'
                f'<div class="ln">{escape(what)} · <b>{_n(total, "sticker")}</b> · print job {escape(str(job.get("job_no")))}</div>'
                f'<div class="how">Cut out this label and stick it on the outside of the box. Cut the stickers below and put all of them in that box.</div>'
                f'</div></div>')
    else:
        head = f'<div class="next">Box <span class="mono">{escape(box["box_no"])}</span> · sheet {sheet} of {sheets}: these stickers go in the same box.</div>'
    grid = "".join(f'<img src="{p["image"]}" alt=""/>' for p in stickers)
    title = f'Nek Sathi · {box["box_no"]} · stickers' + (f" · sheet {sheet} of {sheets}" if sheets > 1 else "")
    sub = f"{_n(n, 'sticker')} on this sheet. Every sticker has its own QR. Keep the stickers of one box together."
    return _page(title, sub, _GRID_CSS, f'{head}<div class="grid">{grid}</div>')


def product_text(ptype: str | None, subtype: str | None) -> str:
    kind = {"vehicle": "Vehicle QR", "tag": "Tag QR", "card": "Digital card"}.get(ptype or "", "Safety QR")
    return f"{subtype} · {kind}" if subtype else kind


def build_packet_sheet(job: dict, boxes: List[dict], packets: Iterable[dict], reprint: bool = False) -> str:
    """One strip per packet: the packet's outside label, then its stickers (the
    same QR on each). ``packets`` carry serial_no, code, box_no, sticker_count,
    url and image (a data URI of the finished sticker)."""
    by_box: dict = {}
    for p in packets:
        by_box.setdefault(p.get("box_no") or "", []).append(p)
    box_of = {b["box_no"]: b for b in boxes}
    out = []
    n = 0
    for box_no, rows in by_box.items():
        b = box_of.get(box_no) or {}
        if box_no:
            out.append(
                f'<div class="boxhead"><div><b class="mono">{escape(box_no)}</b><br/>'
                f'<span>{escape(product_text(job.get("product_type"), job.get("product_subtype")))} · '
                f'{len(rows)} packet{"" if len(rows) == 1 else "s"} on this sheet{" (REPRINT)" if reprint else ""}</span></div>'
                f'<span class="mono">{escape(str(b.get("first_serial") or rows[0]["serial_no"]))}<br/>to {escape(str(b.get("last_serial") or rows[-1]["serial_no"]))}</span></div>')
        for p in rows:
            n += 1
            sid = "s" + "".join(ch for ch in p["serial_no"] if ch.isalnum())
            count = max(1, int(p.get("sticker_count") or 1))
            first = (f'<svg class="st" viewBox="0 0 460 690" role="img" aria-label="Sticker {escape(p["serial_no"])}">'
                     f'<image id="{sid}" width="460" height="690" href="{p["image"]}"/></svg>')
            rest = "".join(f'<svg class="st" viewBox="0 0 460 690" aria-hidden="true"><use href="#{sid}"/></svg>' for _ in range(count - 1))
            code = f' · Code {escape(str(p["code"]))}' if p.get("code") else ""
            out.append(
                f'<div class="pk" data-serial="{escape(p["serial_no"])}">'
                f'<div class="lab"><div class="t">Nek Sathi · packet</div><img src="{_qr_data_uri(p["url"])}" alt=""/>'
                f'<div class="no mono">{escape(p["serial_no"])}</div>'
                f'<div class="sub">{escape(product_text(job.get("product_type"), job.get("product_subtype")))} · {count} sticker{"s" if count != 1 else ""}'
                f'{code}<br/>Box {escape(box_no or "-")}</div></div>{first}{rest}</div>')
    title = f'Nek Sathi · {job.get("job_no", "Print job")} · stickers'
    sub = (f'{n} packet{"" if n == 1 else "s"}. One strip is one packet: the label goes outside the packet, the stickers inside. '
           f'Never mix stickers of two strips.')
    return _page(title, sub, _SHEET_CSS, "\n".join(out))


def _n(n: int, word: str) -> str:
    return f"{n} {word}" if n == 1 else f"{n} {word}s"


def build_box_labels(job: dict, boxes: List[dict], base_url: str) -> str:
    cards = []
    for b in boxes:
        url = f'{base_url}/admin/qr?box={b["box_no"]}'
        cards.append(
            f'<div class="bx"><img src="{_qr_data_uri(url)}" alt=""/><div>'
            f'<div class="brand">Nek Sathi · box</div><div class="no mono">{escape(b["box_no"])}</div>'
            f'<div class="ln">{escape(product_text(b.get("product_type"), b.get("product_subtype")))}<br/>'
            + (f'<b>{_n(int(b.get("count") or 0), "sticker")}</b><br/>' if int(b.get("sticker_count") or 1) == 1 else
               f'<b>{int(b.get("count") or 0)} packets</b> · {_n(int(b.get("sticker_count") or 1), "sticker")} in each<br/>') +
            f'<span class="mono">{escape(str(b.get("first_serial")))}</span><br/>to <span class="mono">{escape(str(b.get("last_serial")))}</span><br/>'
            f'Print job {escape(str(job.get("job_no")))}</div>'
            f'<div class="warn">Scan this label in the admin panel to receive the box or give it to a distributor.</div></div></div>')
    title = f'Nek Sathi · {job.get("job_no", "Print job")} · box labels'
    return _page(title, f"{_n(len(boxes), 'box label')}. Stick one on each box.", _LABEL_CSS, f'<div class="labels">{"".join(cards)}</div>')


def build_job_slip(job: dict, boxes: List[dict]) -> str:
    rows = "".join(
        f'<tr><td class="mono"><b>{escape(b["box_no"])}</b></td><td>{int(b.get("count") or 0)}</td>'
        f'<td class="mono">{escape(str(b.get("first_serial")))}</td><td class="mono">{escape(str(b.get("last_serial")))}</td><td></td></tr>'
        for b in boxes)
    sc = int(job.get("sticker_count") or 1)
    if sc == 1:
        # every sticker has its own QR: boxes of loose stickers, no packets
        heads = "<tr><th>Box</th><th>Stickers</th><th>Packed (count)</th></tr>"
        rows1 = "".join(f'<tr><td class="mono"><b>{escape(b["box_no"])}</b></td><td>{int(b.get("count") or 0)}</td><td></td></tr>' for b in boxes)
        body = f"""<div class="slip">
  <h2>Print job <span class="mono">{escape(str(job.get("job_no")))}</span></h2>
  <div>{escape(product_text(job.get("product_type"), job.get("product_subtype")))}{(" · " + escape(job["label"])) if job.get("label") else ""}</div>
  <div style="margin-top:2mm;font-size:13px"><b>{_n(int(job.get("packets") or 0), "sticker")}</b> · <b>{_n(len(boxes), "box")}</b> of {int(job.get("box_size") or 0)} · every sticker has its own QR</div>
  <ol>
    <li>Each box has its own print file. Print the files one box at a time.</li>
    <li>The label at the top of the first sheet is that box's label. Cut it out and stick it on the outside of the box.</li>
    <li>Cut the stickers and put all stickers of that file in that one box. Never mix the stickers of two boxes.</li>
    <li>If a sheet is spoiled, tear it up and print that sheet again. Never send two copies of the same sticker.</li>
    <li>Send back every box with this slip. Write the count packed in the last column.</li>
  </ol>
  <ol style="font-size:12.5px">
    <li>हर box की अपनी print file है। एक बार में एक ही box की file छापें।</li>
    <li>पहली sheet के ऊपर वाला label उसी box का है: उसे काटकर box के बाहर चिपकाएँ।</li>
    <li>उस file के सारे sticker काटकर उसी box में डालें। दो box के sticker आपस में कभी न मिलाएँ।</li>
    <li>Sheet खराब हो तो उसे फाड़ दें और वही sheet दोबारा छापें। एक ही sticker की दो copy कभी न भेजें।</li>
  </ol>
  <table><thead>{heads}</thead><tbody>{rows1}</tbody></table>
  <div class="sign"><div>Packed by (press)</div><div>Date</div><div>Received by (Nek Sathi)</div></div>
</div>"""
        return _page(f'Nek Sathi · {job.get("job_no", "Print job")} · job slip', "Send this slip to the press with the files.", _SLIP_CSS, body)
    body = f"""<div class="slip">
  <h2>Print job <span class="mono">{escape(str(job.get("job_no")))}</span></h2>
  <div>{escape(product_text(job.get("product_type"), job.get("product_subtype")))}{(" · " + escape(job["label"])) if job.get("label") else ""}</div>
  <div style="margin-top:2mm;font-size:13px"><b>{int(job.get("packets") or 0)} packets</b> · {_n(sc, "sticker")} in each packet ·
    {int(job.get("packets") or 0) * sc} stickers in all · <b>{len(boxes)} boxes</b> of {int(job.get("box_size") or 0)}</div>
  <ol>
    <li>Print the sticker sheet. One strip is one packet.</li>
    <li>Put {"the sticker" if sc == 1 else f"all {sc} stickers"} of a strip in one packet and stick that strip's label on the outside of the packet. Never mix stickers of two strips.</li>
    <li>Put the packets of one box together, in the order printed, and stick that box's label on the box.</li>
    <li>If a strip is spoiled, do not print it again yourself. Tell Nek Sathi the packet number; a reprint file will be sent.</li>
    <li>Send back every box with this slip. Write the count packed in the last column.</li>
  </ol>
  <ol style="font-size:12.5px">
    <li>एक पट्टी = एक packet। एक पट्टी के सारे sticker एक ही packet में जाएँ और उसी पट्टी का label packet के बाहर लगे।</li>
    <li>दो पट्टियों के sticker आपस में कभी न मिलाएँ। खराब पट्टी खुद दोबारा न छापें, packet नंबर बता दें।</li>
  </ol>
  <table><thead><tr><th>Box</th><th>Packets</th><th>First packet</th><th>Last packet</th><th>Packed (count)</th></tr></thead><tbody>{rows}</tbody></table>
  <div class="sign"><div>Packed by (press)</div><div>Date</div><div>Received by (Nek Sathi)</div></div>
</div>"""
    return _page(f'Nek Sathi · {job.get("job_no", "Print job")} · job slip', "Send this slip to the press with the files.", _SLIP_CSS, body)
