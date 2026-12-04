"""Print jobs, boxes and packets: sticker stock run the way SIM cards are.

A PACKET is one QR (one serial number, NS-YYMM-NNNNNN) printed on 1 to 5
stickers that go on one vehicle or item: scanning any of them activates the
whole packet. A BOX is a set of packets with a label; scanning the label gives
the whole box to a distributor. A PRINT JOB is what the press receives.

Packets of a job are "printing" until their box comes back from the press and
is checked in, so a sticker that leaves the press on its own can never be
activated. Every move (made, sent to press, received, given, taken back,
blocked, activated) is kept, and one lookup shows the whole life of a packet.
"""
from __future__ import annotations

import base64
import io
import os
import random
import secrets
from datetime import timedelta, timezone
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Response
from PIL import Image
from pydantic import BaseModel, Field

from app.db import db
from app.security import require_admin
from app.services.packet_print import build_box_labels, build_job_slip, build_packet_sheet, build_sticker_sheet
from app.services.sticker import render_sticker
from app.services import sticker_kinds as SK
from app.services.sticker_kinds import sticker_title
from app.services.stock_qr import check_sticker_count, read_value, slots_for, sticker_total
from app.utils import new_id, now_utc, safe_regex

router = APIRouter()

PRINT_TICKET_MIN = 20
SHEET_MAX_PACKETS = 250          # one print page: a box at a time keeps the file light
NOT_ACTIVE = ["printing", "unclaimed", "sold"]

BOX_STATUS_TEXT = {"printing": "At the press", "in_stock": "In company stock",
                   "with_distributor": "With a distributor", "blocked": "Blocked"}
PACKET_STATUS_TEXT = {"printing": "At the press (not ready)", "unclaimed": "In company stock",
                      "sold": "With a distributor", "assigned": "Activated", "blocked": "Blocked"}


def _base_url() -> str:
    return (os.environ.get("FRONTEND_URL") or os.environ.get("PUBLIC_WEB_URL")
            or os.environ.get("PUBLIC_APP_URL") or "").rstrip("/")


def _who(admin: dict) -> str:
    return admin.get("name") or admin.get("email") or "Admin"


SHEET_STICKERS = 200             # stickers on one print sheet file of a box (50 rows of 4)


class PrintJobIn(BaseModel):
    # How many QR codes to make. Every sticker has its own QR, so this is the
    # number of stickers. (The field keeps its first name, "packets".)
    packets: int = Field(ge=1, le=20000)
    sticker_count: int = Field(default=1, ge=1, le=5)        # copies of one QR; 1 = every sticker is different
    box_size: int = Field(default=100, ge=1, le=10000)
    product_type: Optional[Literal["vehicle", "tag", "card"]] = None
    product_subtype: Optional[str] = Field(default=None, max_length=60)
    label: Optional[str] = Field(default=None, max_length=80)
    notes: Optional[str] = Field(default=None, max_length=300)
    number_on_sticker: bool = False                          # nothing readable is printed on a sticker
    ready_now: bool = True                                   # straight into company stock (False: wait for "Receive")


class KindIn(BaseModel):
    product_type: Literal["vehicle", "tag", "card"]
    name: str = Field(min_length=1, max_length=40)


class TicketIn(BaseModel):
    kind: Literal["stickers", "labels", "slip"] = "stickers"
    box_no: Optional[str] = None
    serials: Optional[List[str]] = None                      # a reprint of these packets only
    sheet: int = Field(default=1, ge=1, le=200)              # which sheet file of a big box


class ReceiveIn(BaseModel):
    box_no: str
    checks: List[str] = []                                   # packets scanned from inside the box
    skip_check: bool = False


class GiveIn(BaseModel):
    vendor_id: str


class BlockIn(BaseModel):
    blocked: bool = True
    note: Optional[str] = Field(default=None, max_length=200)


class VoidIn(BaseModel):
    serials: List[str] = Field(min_length=1, max_length=500)
    note: Optional[str] = Field(default=None, max_length=200)


async def _unique_codes(n: int) -> list:
    """n six-digit codes that no sticker in stock has yet (the code is what a
    person types when the QR cannot be scanned, so two must never be the same)."""
    out: list = []
    seen: set = set()
    for _ in range(25):
        if len(out) >= n:
            break
        cand = list({f"{random.randint(0, 999999):06d}" for _ in range((n - len(out)) * 2 + 20)} - seen)
        taken: set = set()
        for i in range(0, len(cand), 2000):
            async for d in db.qr_inventory.find({"code": {"$in": cand[i:i + 2000]}}, {"code": 1}):
                taken.add(d.get("code"))
        for c in cand:
            if c not in taken and len(out) < n:
                out.append(c)
                seen.add(c)
    return out


async def _next_seq(coll, field: str = "seq") -> int:
    last = await coll.find_one(sort=[(field, -1)])
    return int((last or {}).get(field) or 0) + 1


async def _status_counts(match: dict, key: str) -> dict:
    """{key value: {status: count}} over the stickers that match."""
    out: dict = {}
    async for g in db.qr_inventory.aggregate([
        {"$match": match},
        {"$group": {"_id": {"k": f"${key}", "s": "$status"}, "n": {"$sum": 1}}},
    ]):
        out.setdefault(g["_id"].get("k"), {})[g["_id"].get("s") or ""] = g["n"]
    return out


def _counts_out(c: dict) -> dict:
    return {"total": sum(c.values()), "printing": c.get("printing", 0), "in_stock": c.get("unclaimed", 0),
            "with_distributor": c.get("sold", 0), "activated": c.get("assigned", 0), "blocked": c.get("blocked", 0)}


def _job_out(j: dict, counts: Optional[dict] = None) -> dict:
    return {"id": j["id"], "job_no": j["job_no"], "label": j.get("label"), "product_type": j.get("product_type"),
            "product_subtype": j.get("product_subtype"), "packets": j.get("packets"), "sticker_count": j.get("sticker_count"),
            "box_size": j.get("box_size"), "boxes": j.get("boxes"), "first_serial": j.get("first_serial"),
            "last_serial": j.get("last_serial"), "status": j.get("status"), "number_on_sticker": bool(j.get("number_on_sticker", True)),
            "created_at": j.get("created_at"), "created_by_name": j.get("created_by_name"),
            "sent_at": j.get("sent_at"), "sent_by_name": j.get("sent_by_name"), "received_at": j.get("received_at"),
            "downloads": len(j.get("downloads") or []), "last_download": (j.get("downloads") or [None])[-1],
            "notes": j.get("notes"), "counts": _counts_out(counts or {})}


def _box_out(b: dict, counts: Optional[dict] = None) -> dict:
    return {"id": b["id"], "box_no": b["box_no"], "job_id": b.get("job_id"), "job_no": b.get("job_no"),
            "count": b.get("count"), "first_serial": b.get("first_serial"), "last_serial": b.get("last_serial"),
            "product_type": b.get("product_type"), "product_subtype": b.get("product_subtype"),
            "sticker_count": b.get("sticker_count"), "status": b.get("status"),
            "sheets": max(1, -(-int(b.get("count") or 0) // SHEET_STICKERS)) if int(b.get("sticker_count") or 1) == 1 else 1,
            "status_text": BOX_STATUS_TEXT.get(b.get("status") or "", b.get("status")),
            "vendor_id": b.get("vendor_id"), "vendor_name": b.get("vendor_name"),
            "received_at": b.get("received_at"), "given_at": b.get("given_at"), "created_at": b.get("created_at"),
            "counts": _counts_out(counts or {}), "events": (b.get("events") or [])[-30:]}


async def _event(box: dict, kind: str, admin: dict, **extra) -> None:
    await db.qr_boxes.update_one({"id": box["id"]}, {"$push": {"events": {
        "at": now_utc(), "kind": kind, "by_name": _who(admin), **{k: v for k, v in extra.items() if v is not None}}}})


async def _find_box(box_no: str) -> dict:
    key = (box_no or "").strip().upper()
    box = await db.qr_boxes.find_one({"box_no": key})
    if not box:
        raise HTTPException(404, "Box not found. Check the box number on the label.")
    return box


# ------------------------------------------------------------------ print jobs
@router.post("/admin/qr/print-jobs")
async def print_job_create(body: PrintJobIn, admin: dict = Depends(require_admin)):
    """Make the packets and boxes of one print run. Nothing can be activated
    until a box is received back from the press (unless ready_now is set)."""
    from app.routers.admin.qr import _next_serial
    made = now_utc()
    job_id = new_id()
    job_seq = await _next_seq(db.qr_print_jobs, "seq_no")
    job_no = f"PJ-{job_seq:04d}"
    box_seq = await _next_seq(db.qr_boxes)
    start_seq = await _next_seq(db.qr_inventory)
    codes = await _unique_codes(body.packets)
    status = "unclaimed" if body.ready_now else "printing"
    label = (body.label or "").strip() or f"{job_no} · {made.strftime('%d %b %Y')}"
    docs, boxes = [], []
    for i in range(body.packets):
        if i % body.box_size == 0:
            n = box_seq + len(boxes)
            boxes.append({"id": new_id(), "seq": n, "box_no": f"BX-{made.strftime('%y%m')}-{n:04d}", "job_id": job_id, "job_no": job_no,
                          "count": 0, "first_serial": None, "last_serial": None, "product_type": body.product_type,
                          "product_subtype": body.product_subtype, "sticker_count": body.sticker_count,
                          "status": "in_stock" if body.ready_now else "printing", "vendor_id": None, "vendor_name": None,
                          "received_at": made if body.ready_now else None, "created_at": made,
                          "events": [{"at": made, "kind": "made", "by_name": _who(admin)}]})
        box = boxes[-1]
        seq = start_seq + i
        serial = _next_serial(seq)
        box["count"] += 1
        box["first_serial"] = box["first_serial"] or serial
        box["last_serial"] = serial
        docs.append({
            "id": new_id(), "seq": seq, "serial_no": serial, "qr_id": new_id(),
            "code": codes[i] if i < len(codes) else None,
            "batch_id": job_id, "batch_label": label, "notes": body.notes,
            "job_no": job_no, "box_no": box["box_no"], "box_id": box["id"], "sticker_count": body.sticker_count,
            "intended_type": body.product_type, "intended_subtype": body.product_subtype,
            "org_name": None, "org_id": None,
            "assigned_to_user_id": None, "product_type": None, "assigned_at": None,
            "status": status, "sold_to_vendor": None, "sold_at": None,
            "created_at": made, "created_by": admin["id"],
        })
    await db.qr_inventory.insert_many(docs)
    await db.qr_boxes.insert_many(boxes)
    job = {"id": job_id, "seq_no": job_seq, "job_no": job_no, "label": label, "notes": body.notes,
           "product_type": body.product_type, "product_subtype": body.product_subtype,
           "packets": body.packets, "sticker_count": body.sticker_count, "box_size": body.box_size, "boxes": len(boxes),
           "first_serial": docs[0]["serial_no"], "last_serial": docs[-1]["serial_no"],
           "number_on_sticker": body.number_on_sticker,
           "status": "received" if body.ready_now else "created", "received_at": made if body.ready_now else None,
           "created_at": made, "created_by": admin["id"], "created_by_name": _who(admin), "downloads": []}
    await db.qr_print_jobs.insert_one(dict(job))
    return {**_job_out(job, {status: body.packets}), "box_nos": [b["box_no"] for b in boxes]}


@router.get("/admin/qr/print-jobs")
async def print_job_list(_: dict = Depends(require_admin), limit: int = 50):
    jobs = [j async for j in db.qr_print_jobs.find({}).sort("seq_no", -1).limit(max(1, min(200, limit)))]
    counts = await _status_counts({"batch_id": {"$in": [j["id"] for j in jobs]}}, "batch_id") if jobs else {}
    return {"items": [_job_out(j, counts.get(j["id"])) for j in jobs]}


async def _job(job_id: str) -> dict:
    job = await db.qr_print_jobs.find_one({"id": job_id}) or await db.qr_print_jobs.find_one({"job_no": (job_id or "").upper()})
    if not job:
        raise HTTPException(404, "Print job not found")
    return job


@router.get("/admin/qr/print-jobs/{job_id}")
async def print_job_get(job_id: str, _: dict = Depends(require_admin)):
    job = await _job(job_id)
    boxes = [b async for b in db.qr_boxes.find({"job_id": job["id"]}).sort("seq", 1)]
    bc = await _status_counts({"batch_id": job["id"]}, "box_no")
    jc = await _status_counts({"batch_id": job["id"]}, "batch_id")
    return {"job": _job_out(job, jc.get(job["id"])), "boxes": [_box_out(b, bc.get(b["box_no"])) for b in boxes]}


@router.post("/admin/qr/print-jobs/{job_id}/sent")
async def print_job_sent(job_id: str, admin: dict = Depends(require_admin)):
    job = await _job(job_id)
    if job.get("status") == "created":
        await db.qr_print_jobs.update_one({"id": job["id"]}, {"$set": {"status": "sent", "sent_at": now_utc(), "sent_by_name": _who(admin)}})
    return {"ok": True, "status": "sent" if job.get("status") == "created" else job.get("status")}


@router.get("/admin/qr/print-jobs/{job_id}/export.csv")
async def print_job_csv(job_id: str, _: dict = Depends(require_admin)):
    """For a press that prints from data: one row per packet."""
    job = await _job(job_id)
    base = _base_url()
    rows = ["job_no,box_no,packet_no,code,stickers_in_packet,qr_url,status"]
    async for d in db.qr_inventory.find({"batch_id": job["id"]}).sort("seq", 1):
        rows.append(",".join([job["job_no"], d.get("box_no") or "", d["serial_no"], d.get("code") or "",
                              str(d.get("sticker_count") or 1), f"{base}/claim/{d['serial_no']}", d.get("status") or ""]))
    return Response(content="\n".join(rows) + "\n", media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="nek-sathi-{job["job_no"]}.csv"'})


@router.post("/admin/qr/print-jobs/{job_id}/print-ticket")
async def print_job_ticket(job_id: str, body: TicketIn, admin: dict = Depends(require_admin)):
    """A print page opens in a new browser tab, which cannot send the login, so
    the admin first gets a link that works for a few minutes. Every sticker file
    taken out is recorded: the same file printed twice gives duplicate stickers."""
    job = await _job(job_id)
    box_no = (body.box_no or "").strip().upper() or None
    before = [d for d in (job.get("downloads") or []) if d.get("kind") == "stickers" and d.get("box_no") == box_no
              and int(d.get("sheet") or 1) == body.sheet and not d.get("reprint")]
    ticket = secrets.token_urlsafe(24)
    serials = [s.strip().upper() for s in (body.serials or []) if s and s.strip()][:500]
    await db.print_tickets.insert_one({"ticket": ticket, "batch_id": job["id"], "admin_id": admin["id"], "kind": body.kind,
                                       "box_no": box_no, "serials": serials or None, "sheet": body.sheet,
                                       "expires_at": now_utc() + timedelta(minutes=PRINT_TICKET_MIN)})
    if body.kind == "stickers":
        await db.qr_print_jobs.update_one({"id": job["id"]}, {"$push": {"downloads": {
            "at": now_utc(), "by_name": _who(admin), "kind": "stickers",
            "box_no": box_no, "sheet": body.sheet, "reprint": bool(serials)}}})
    return {"ticket": ticket, "minutes": PRINT_TICKET_MIN, "kind": body.kind,
            "taken_before": len(before), "last_taken": before[-1] if before else None}


async def _ticket(job_id: str, ticket: Optional[str]) -> dict:
    row = await db.print_tickets.find_one({"ticket": ticket or "", "batch_id": job_id})
    exp = (row or {}).get("expires_at")
    if exp is not None and exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if not row or not exp or exp <= now_utc():
        raise HTTPException(401, "This print link has expired. Open it again from the admin panel.")
    return row


# ---------------------------------------------------------------- kinds (Car, Keys, Wallet ...)
@router.get("/admin/qr/kinds")
async def kinds_list(_: dict = Depends(require_admin)):
    """The kinds to choose from in a print job, and what a sticker of each says."""
    return await SK.all_kinds(db)


@router.post("/admin/qr/kinds")
async def kinds_add(body: KindIn, admin: dict = Depends(require_admin)):
    """The "+" button: add a kind of your own (Helmet, Laptop bag ...)."""
    try:
        name = await SK.add_kind(db, body.product_type, body.name)
    except ValueError as e:
        raise HTTPException(422, str(e))
    return {"added": name, "kinds": await SK.all_kinds(db)}


@router.delete("/admin/qr/kinds")
async def kinds_remove(product_type: Literal["vehicle", "tag", "card"], name: str, admin: dict = Depends(require_admin)):
    """Remove a kind the admin added. Built-in kinds stay; stickers already made keep their kind."""
    if not await SK.remove_kind(db, product_type, name):
        raise HTTPException(404, "This kind is not one you added, so it cannot be removed.")
    return {"removed": name, "kinds": await SK.all_kinds(db)}


@router.get("/admin/qr/print-jobs/{job_id}/print.html")
async def print_job_page(job_id: str, ticket: Optional[str] = None):
    """The print files of a job. Public by design, guarded by the short-lived ticket."""
    job = await db.qr_print_jobs.find_one({"id": job_id})
    if not job:
        raise HTTPException(404, "Print job not found")
    row = await _ticket(job_id, ticket)
    boxes = [b async for b in db.qr_boxes.find({"job_id": job_id}).sort("seq", 1)]
    kind = row.get("kind") or "stickers"
    if kind == "labels":
        return Response(content=build_box_labels(job, boxes, _base_url()), media_type="text/html; charset=utf-8")
    if kind == "slip":
        return Response(content=build_job_slip(job, boxes), media_type="text/html; charset=utf-8")
    filt: dict = {"batch_id": job_id}
    if row.get("serials"):
        filt["serial_no"] = {"$in": row["serials"]}
    elif row.get("box_no"):
        filt["box_no"] = row["box_no"]
    base = _base_url()
    # a tag sticker carries the name of its kind ("Key Safety QR"); a vehicle
    # sticker keeps the words of the artwork
    job_title = sticker_title(job.get("product_type"), job.get("product_subtype"))
    single = int(job.get("sticker_count") or 1) == 1 and bool(row.get("box_no")) and not row.get("serials")
    sheet = max(1, int(row.get("sheet") or 1))
    per = SHEET_STICKERS if single else SHEET_MAX_PACKETS
    packets = []
    async for d in db.qr_inventory.find(filt).sort("seq", 1).skip((sheet - 1) * per if single else 0).limit(per):
        url = f"{base}/claim/{d['serial_no']}"
        title = sticker_title(d.get("intended_type"), d.get("intended_subtype")) if d.get("intended_type") else job_title
        png = render_sticker(url, title=title, serial=d["serial_no"] if job.get("number_on_sticker", True) else None)
        img = Image.open(io.BytesIO(png)).convert("RGB")
        img.thumbnail((460, 690))
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=85)
        packets.append({"serial_no": d["serial_no"], "code": d.get("code"), "box_no": d.get("box_no"),
                        "sticker_count": d.get("sticker_count") or job.get("sticker_count") or 1, "url": url,
                        "image": "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()})
    if not packets:
        raise HTTPException(404, "No stickers for this print file")
    if single:
        # every sticker has its own QR: the box label on top, then the stickers of this box
        box = next((b for b in boxes if b["box_no"] == row["box_no"]), None) or {"box_no": row["box_no"], "count": len(packets)}
        sheets = max(1, -(-int(box.get("count") or len(packets)) // per))
        return Response(content=build_sticker_sheet(job, box, packets, base, sheet=sheet, sheets=sheets), media_type="text/html; charset=utf-8")
    return Response(content=build_packet_sheet(job, boxes, packets, reprint=bool(row.get("serials"))), media_type="text/html; charset=utf-8")


async def _job_received_if_done(job_id: str) -> None:
    left = await db.qr_boxes.count_documents({"job_id": job_id, "status": "printing"})
    if left == 0:
        await db.qr_print_jobs.update_one({"id": job_id, "status": {"$ne": "received"}},
                                          {"$set": {"status": "received", "received_at": now_utc()}})


async def _receive_box(box: dict, admin: dict, note: Optional[str] = None) -> int:
    now = now_utc()
    r = await db.qr_inventory.update_many({"box_no": box["box_no"], "status": "printing"},
                                          {"$set": {"status": "unclaimed", "received_at": now}})
    await db.qr_boxes.update_one({"id": box["id"]}, {"$set": {"status": "in_stock", "received_at": now, "received_by_name": _who(admin)}})
    await _event(box, "received", admin, note=note, packets=r.modified_count)
    await _job_received_if_done(box["job_id"])
    return r.modified_count


@router.post("/admin/qr/print-jobs/{job_id}/receive-all")
async def print_job_receive_all(job_id: str, admin: dict = Depends(require_admin)):
    """Every box of the job came back and was counted by hand: take them all into stock."""
    job = await _job(job_id)
    n = 0
    async for box in db.qr_boxes.find({"job_id": job["id"], "status": "printing"}):
        n += await _receive_box(box, admin, note="received without a scan check")
    await _job_received_if_done(job["id"])
    return {"ok": True, "packets": n}


# ------------------------------------------------------------------------ boxes
@router.get("/admin/qr/boxes")
async def box_list(_: dict = Depends(require_admin), status: Optional[str] = None, job_id: Optional[str] = None,
                   vendor_id: Optional[str] = None, q: Optional[str] = None, skip: int = 0, limit: int = 50):
    filt: dict = {}
    if status:
        filt["status"] = status
    if job_id:
        filt["job_id"] = job_id
    if vendor_id:
        filt["vendor_id"] = vendor_id
    if q:
        rx = {"$regex": safe_regex(q.strip()), "$options": "i"}
        filt["$or"] = [{"box_no": rx}, {"vendor_name": rx}, {"job_no": rx}]
    skip, limit = max(0, skip), max(1, min(200, limit))
    total = await db.qr_boxes.count_documents(filt)
    boxes = [b async for b in db.qr_boxes.find(filt).sort("seq", -1).skip(skip).limit(limit)]
    counts = await _status_counts({"box_no": {"$in": [b["box_no"] for b in boxes]}}, "box_no") if boxes else {}
    summary = {}
    async for g in db.qr_boxes.aggregate([{"$group": {"_id": "$status", "n": {"$sum": 1}}}]):
        summary[g["_id"] or ""] = g["n"]
    return {"total": total, "items": [_box_out(b, counts.get(b["box_no"])) for b in boxes], "summary": summary}


@router.get("/admin/qr/boxes/{box_no}")
async def box_get(box_no: str, _: dict = Depends(require_admin)):
    box = await _find_box(box_no)
    counts = await _status_counts({"box_no": box["box_no"]}, "box_no")
    packets = []
    async for d in db.qr_inventory.find({"box_no": box["box_no"]}).sort("seq", 1).limit(500):
        packets.append({"serial_no": d["serial_no"], "code": d.get("code"), "status": d.get("status"),
                        "status_text": PACKET_STATUS_TEXT.get(d.get("status") or "", d.get("status")),
                        "sold_to_vendor": d.get("sold_to_vendor"), "overflow": bool(d.get("overflow")), "void": bool(d.get("void"))})
    return {"box": _box_out(box, counts.get(box["box_no"])), "packets": packets}


@router.post("/admin/qr/boxes/receive")
async def box_receive(body: ReceiveIn, admin: dict = Depends(require_admin)):
    """The box came back from the press. The admin scans the box label and one
    or more packets from inside it; a packet of another box stops the check."""
    box = await _find_box(body.box_no)
    if box.get("status") == "blocked":
        raise HTTPException(409, "This box is blocked. Unblock it first.")
    checked = []
    for raw in body.checks[:20]:
        kind, val = read_value(raw)
        inv = None
        if kind == "serial":
            inv = await db.qr_inventory.find_one({"serial_no": val}) or await db.qr_inventory.find_one({"serial_no": val.upper()})
        elif kind == "code":
            inv = await db.qr_inventory.find_one({"code": val, "box_no": box["box_no"]}) or await db.qr_inventory.find_one({"code": val})
        if not inv:
            raise HTTPException(409, "This is not a Nek Sathi packet from a print job. Scan the QR on a packet from this box.")
        if inv.get("box_no") != box["box_no"]:
            raise HTTPException(409, f'Packet {inv["serial_no"]} belongs to box {inv.get("box_no") or "none"}, not {box["box_no"]}. '
                                     f'The packing is mixed up: check this box before taking it in.')
        checked.append(inv["serial_no"])
    if not checked and not body.skip_check:
        raise HTTPException(422, "Scan at least one packet from inside the box, or choose to receive without checking.")
    if box.get("status") != "printing":
        return {"ok": True, "already": True, "box": _box_out(box), "checked": checked, "packets": 0}
    n = await _receive_box(box, admin, note=(f"checked {len(checked)} packet{'' if len(checked) == 1 else 's'}" if checked else "received without a scan check"))
    fresh = await db.qr_boxes.find_one({"id": box["id"]})
    return {"ok": True, "already": False, "box": _box_out(fresh), "checked": checked, "packets": n}


@router.post("/admin/qr/boxes/{box_no}/give")
async def box_give(box_no: str, body: GiveIn, admin: dict = Depends(require_admin)):
    """Give the whole box to a distributor: every packet still in company stock moves to their stock."""
    box = await _find_box(box_no)
    vendor = await db.vendors.find_one({"id": body.vendor_id})
    if not vendor:
        raise HTTPException(404, "Distributor not found")
    if vendor.get("active") is False:
        raise HTTPException(409, f'{vendor["name"]} is switched off. Switch the distributor on first.')
    if box.get("status") == "printing":
        raise HTTPException(409, "This box is still at the press. Receive it first.")
    if box.get("status") == "blocked":
        raise HTTPException(409, "This box is blocked. Unblock it first.")
    now = now_utc()
    r = await db.qr_inventory.update_many({"box_no": box["box_no"], "status": "unclaimed"}, {"$set": {
        "status": "sold", "sold_to_vendor": vendor["name"], "sold_vendor_id": vendor["id"], "sold_at": now}, "$unset": {"overflow": ""}})
    if r.modified_count == 0:
        holder = box.get("vendor_name")
        raise HTTPException(409, f"No packet of this box is in company stock{f' (it is with {holder})' if holder else ''}. "
                                 f"Take the box back first to give it to someone else.")
    await db.qr_boxes.update_one({"id": box["id"]}, {"$set": {"status": "with_distributor", "vendor_id": vendor["id"],
                                                              "vendor_name": vendor["name"], "given_at": now}})
    await _event(box, "given", admin, vendor_name=vendor["name"], packets=r.modified_count)
    return {"ok": True, "packets": r.modified_count, "vendor_name": vendor["name"], "box_no": box["box_no"]}


@router.post("/admin/qr/boxes/{box_no}/take-back")
async def box_take_back(box_no: str, admin: dict = Depends(require_admin)):
    """The distributor returned the box: packets not yet activated go back to company stock."""
    box = await _find_box(box_no)
    r = await db.qr_inventory.update_many({"box_no": box["box_no"], "status": "sold"}, {
        "$set": {"status": "unclaimed", "sold_to_vendor": None, "sold_vendor_id": None, "sold_at": None}})
    if box.get("status") == "with_distributor":
        await db.qr_boxes.update_one({"id": box["id"]}, {"$set": {"status": "in_stock", "vendor_id": None, "vendor_name": None}})
    await _event(box, "taken_back", admin, vendor_name=box.get("vendor_name"), packets=r.modified_count)
    return {"ok": True, "packets": r.modified_count, "box_no": box["box_no"]}


@router.post("/admin/qr/boxes/{box_no}/block")
async def box_block(box_no: str, body: BlockIn, admin: dict = Depends(require_admin)):
    """A lost or stolen box: no packet of it can be activated until it is unblocked."""
    box = await _find_box(box_no)
    n = 0
    if body.blocked:
        if box.get("status") == "blocked":
            return {"ok": True, "packets": 0, "status": "blocked"}
        for st in NOT_ACTIVE:
            r = await db.qr_inventory.update_many({"box_no": box["box_no"], "status": st},
                                                  {"$set": {"status": "blocked", "prev_status": st, "box_blocked": True}})
            n += r.modified_count
        await db.qr_boxes.update_one({"id": box["id"]}, {"$set": {"status": "blocked", "prev_status": box.get("status")}})
        await _event(box, "blocked", admin, note=body.note, packets=n)
        return {"ok": True, "packets": n, "status": "blocked"}
    if box.get("status") != "blocked":
        return {"ok": True, "packets": 0, "status": box.get("status")}
    for st in NOT_ACTIVE:
        r = await db.qr_inventory.update_many({"box_no": box["box_no"], "status": "blocked", "box_blocked": True, "prev_status": st},
                                              {"$set": {"status": st}, "$unset": {"box_blocked": ""}})
        n += r.modified_count
    back = box.get("prev_status") or "in_stock"
    await db.qr_boxes.update_one({"id": box["id"]}, {"$set": {"status": back}})
    await _event(box, "unblocked", admin, note=body.note, packets=n)
    return {"ok": True, "packets": n, "status": back}


# ---------------------------------------------------------------------- packets
@router.post("/admin/qr/packets/void")
async def packets_void(body: VoidIn, admin: dict = Depends(require_admin)):
    """Packets that were spoiled or never came back from the press: they can never be activated."""
    done, skipped = [], []
    for raw in body.serials:
        serial = (raw or "").strip().upper()
        if not serial:
            continue
        inv = await db.qr_inventory.find_one({"serial_no": serial})
        if not inv or inv.get("status") == "assigned":
            skipped.append(serial)
            continue
        await db.qr_inventory.update_one({"id": inv["id"]}, {"$set": {
            "status": "blocked", "prev_status": inv.get("status") if inv.get("status") != "blocked" else inv.get("prev_status"),
            "void": True, "void_note": body.note, "void_at": now_utc(), "void_by_name": _who(admin)}})
        done.append(serial)
    return {"ok": True, "voided": done, "skipped": skipped}


async def _find_packets(value: str) -> list:
    kind, val = read_value(value)
    if kind in ("empty", "item"):
        return []
    if kind == "code":
        rows = [d async for d in db.qr_inventory.find({"code": val}).limit(5)]
        if rows:
            return rows
    d = await db.qr_inventory.find_one({"serial_no": val}) or await db.qr_inventory.find_one({"serial_no": val.upper()})
    return [d] if d else []


@router.get("/admin/qr/packet")
async def packet_history(value: str = "", _: dict = Depends(require_admin)):
    """Scan or type a packet (QR, packet number or 6-digit code): where it is now and everything that happened to it."""
    rows = await _find_packets(value[:300])
    if not rows:
        return {"ok": False, "message": "No packet found for this QR, number or code."}
    if len(rows) > 1:
        return {"ok": False, "message": "More than one old sticker has this code. Type the packet number (NS-...) or scan the QR.",
                "matches": [r["serial_no"] for r in rows]}
    d = rows[0]
    box = await db.qr_boxes.find_one({"box_no": d.get("box_no")}) if d.get("box_no") else None
    job = await db.qr_print_jobs.find_one({"id": d.get("batch_id")}) if d.get("batch_id") else None
    t = []

    def add(at, text):
        if at is not None:
            t.append({"at": at, "text": text})

    add(d.get("created_at"), f'Made{(" in print job " + job["job_no"]) if job else ""}{(" · box " + d["box_no"]) if d.get("box_no") else ""}')
    if job and job.get("sent_at"):
        add(job["sent_at"], f'Print job sent to the press by {job.get("sent_by_name") or "admin"}')
    for ev in (box or {}).get("events") or []:
        k = ev.get("kind")
        if k == "received":
            add(ev.get("at"), f'Box received from the press by {ev.get("by_name")}')
        elif k == "given":
            add(ev.get("at"), f'Box given to {ev.get("vendor_name")} by {ev.get("by_name")}')
        elif k == "taken_back":
            add(ev.get("at"), f'Box taken back{(" from " + ev["vendor_name"]) if ev.get("vendor_name") else ""} by {ev.get("by_name")}')
        elif k == "blocked":
            add(ev.get("at"), f'Box blocked by {ev.get("by_name")}{(": " + ev["note"]) if ev.get("note") else ""}')
        elif k == "unblocked":
            add(ev.get("at"), f'Box unblocked by {ev.get("by_name")}')
    if d.get("sold_at") and d.get("sold_to_vendor") and not (box and box.get("given_at") == d.get("sold_at")):
        add(d["sold_at"], f'In the stock of {d["sold_to_vendor"]}' + (" (sold outside the boxes given to them)" if d.get("overflow") else ""))
    if d.get("void"):
        add(d.get("void_at"), f'Marked as void by {d.get("void_by_name") or "admin"}{(": " + d["void_note"]) if d.get("void_note") else ""}')
    customer = item = sale = None
    if d.get("assigned_to_user_id"):
        u = await db.users.find_one({"id": d["assigned_to_user_id"]}, {"id": 1, "name": 1, "phone": 1})
        if u:
            customer = {"id": u["id"], "name": u.get("name"), "phone": u.get("phone"), "to": f'/admin/users/{u["id"]}'}
    main_qr = d.get("linked_qr_id") or d["qr_id"]         # several stickers of one item share the item's QR id
    v = await db.vehicles.find_one({"qr_id": main_qr}, {"id": 1, "number_plate": 1, "vehicle_type": 1})
    tg = None if v else await db.tags.find_one({"qr_id": main_qr}, {"id": 1, "name": 1, "tag_type": 1})
    if v:
        item = {"kind": "vehicle", "label": v.get("number_plate"), "sub": v.get("vehicle_type")}
    elif tg:
        item = {"kind": "tag", "label": tg.get("name"), "sub": tg.get("tag_type")}
    ar = await db.assign_requests.find_one({"$or": [{"inv_id": d["id"]}, {"extra_inv_ids": d["id"]}], "used": True})
    if d.get("hold_request_id"):
        rq = await db.activation_requests.find_one({"id": d["hold_request_id"]})
        if rq:
            add(rq.get("created_at"), f'{rq.get("user_name") or "A customer"} asked to activate it for '
                                      f'{rq.get("number_plate") or rq.get("item_name") or "an item"}: waiting for '
                                      f'{(rq.get("vendor_name") or "the distributor") if rq.get("vendor_id") else "Nek Sathi (the admin)"} to accept')
    # stickers straight from Nek Sathi's stock that the admin accepted for a customer
    direct = None if (ar or d.get("order_id")) else await db.activation_requests.find_one({"inv_ids": d["id"], "status": "approved", "vendor_id": None})
    if ar:
        vend = await db.vendors.find_one({"id": ar.get("vendor_id")}, {"name": 1}) if ar.get("vendor_id") else None
        sale = {"by": (vend or {}).get("name"), "plan_name": ar.get("plan_name"), "payment_mode": ar.get("payment_mode")}
    if d.get("assigned_at"):
        who = (customer or {}).get("name") or "the customer"
        what = f' for {item["label"]}' if item and item.get("label") else ""
        if sale and sale.get("by"):
            add(d["assigned_at"], f'Sold and activated by {sale["by"]} to {who}{what}{(" · " + sale["plan_name"]) if sale.get("plan_name") else ""}')
        elif d.get("order_id"):
            add(d["assigned_at"], f'Used for the online order of {who}{what} by {d.get("order_by_name") or "admin"}')
        elif direct:
            paid = "plan paid to Nek Sathi" if direct.get("plan_paid") else "the customer pays for the plan in the app"
            add(d["assigned_at"], f'Request of {who}{what} accepted by {direct.get("answered_by_name") or "admin"} ({paid})')
        else:
            add(d["assigned_at"], f'Activated by {who}{what}' + (f' (packet was in the stock of {d["sold_to_vendor"]})' if d.get("sold_to_vendor") else ""))
    t.sort(key=lambda x: (x["at"].replace(tzinfo=timezone.utc) if getattr(x["at"], "tzinfo", None) is None else x["at"]))
    return {"ok": True, "packet": {
        "serial_no": d["serial_no"], "code": d.get("code"), "status": d.get("status"),
        "status_text": "Void (never to be used)" if d.get("void") else PACKET_STATUS_TEXT.get(d.get("status") or "", d.get("status")),
        "sticker_count": d.get("sticker_count") or 1, "product_type": d.get("intended_type"), "product_subtype": d.get("intended_subtype"),
        "box_no": d.get("box_no"), "box_status": (box or {}).get("status"), "job_no": (job or {}).get("job_no") or d.get("job_no"),
        "batch_label": d.get("batch_label"), "distributor": d.get("sold_to_vendor"), "overflow": bool(d.get("overflow")),
        "customer": customer, "item": item, "sale": sale, "online_order": bool(d.get("order_id")),
        "slot": d.get("slot"), "waiting": bool(d.get("hold_request_id")),
        # the other stickers on the same vehicle or tag
        "with": [x["serial_no"] async for x in db.qr_inventory.find(
            {"item_id": d["item_id"], "id": {"$ne": d["id"]}}, {"serial_no": 1}).limit(6)] if d.get("item_id") else []},
        "timeline": t}


@router.get("/admin/qr/overflow")
async def overflow_list(_: dict = Depends(require_admin), vendor_id: Optional[str] = None, limit: int = 200):
    """Packets a distributor sold that were never given to them (they came from
    company stock). The sale went through; this list is for the hand-over record and the bill."""
    filt: dict = {"overflow": True}
    if vendor_id:
        filt["sold_vendor_id"] = vendor_id
    by: dict = {}
    async for g in db.qr_inventory.aggregate([{"$match": {"overflow": True}},
                                              {"$group": {"_id": {"id": "$sold_vendor_id", "name": "$sold_to_vendor"}, "n": {"$sum": 1}}}]):
        by[g["_id"].get("id") or ""] = {"vendor_id": g["_id"].get("id"), "vendor_name": g["_id"].get("name"), "count": g["n"]}
    items = []
    async for d in db.qr_inventory.find(filt).sort("assigned_at", -1).limit(max(1, min(500, limit))):
        items.append({"serial_no": d["serial_no"], "box_no": d.get("box_no"), "vendor_name": d.get("sold_to_vendor"),
                      "vendor_id": d.get("sold_vendor_id"), "at": d.get("assigned_at") or d.get("sold_at")})
    return {"by_distributor": sorted(by.values(), key=lambda x: -x["count"]), "items": items}


# =========================================================================== online orders from stock
# A customer who ordered on the website is sent stickers from company stock:
# the admin scans the stickers for that order (two for a vehicle: front and
# back; a bike may add the helmet; a tag one or two). They are active for that
# vehicle at once, so nothing is printed for one order, and the parcel is sent.
class OrderPacketIn(BaseModel):
    value: Optional[str] = Field(default=None, max_length=300)        # one scanned QR, number or 6-digit code
    values: List[str] = Field(default_factory=list, max_length=4)     # every sticker for this order


OPEN_FOR_PACKET = ("paid", "generating")
_STICKER_BACK = {"assigned_to_user_id": "", "assigned_at": "", "order_id": "", "online_order": "", "order_by_name": "",
                 "product_type": "", "linked_qr_id": "", "slot": "", "item_id": ""}


async def _free_order_stickers(oid: str) -> None:
    await db.qr_inventory.update_many({"order_id": oid, "status": "assigned"}, {"$set": {"status": "unclaimed"}, "$unset": _STICKER_BACK})


@router.post("/admin/orders/{oid}/packet")
async def order_use_packet(oid: str, body: OrderPacketIn, admin: dict = Depends(require_admin)):
    from app.routers.commerce import _coll, _order_target, advance_order
    o = await db.qr_orders.find_one({"id": oid})
    if not o:
        raise HTTPException(404, "Order not found")
    if not o.get("paid") or o.get("refunded"):
        raise HTTPException(409, "Stock stickers can be used only for a paid order that is not refunded.")
    if o.get("packet_serial"):
        raise HTTPException(409, "This order already has its stickers. Take them off first to change them.")
    if o.get("status") not in OPEN_FOR_PACKET:
        raise HTTPException(409, "The sticker for this order is already printed. Stock stickers can be used only before that.")
    product, tid = _order_target(o)
    doc = await _coll(product).find_one({"id": tid}) if tid else None
    if not doc:
        raise HTTPException(404, "The vehicle or tag of this order was not found.")
    raws = [v for v in ([body.value] if body.value else []) + list(body.values or []) if (v or "").strip()]
    if not raws:
        raise HTTPException(422, "Scan the stickers for this order.")
    stickers, seen = [], set()
    for raw in raws:
        rows = await _find_packets(raw[:300])
        if not rows:
            raise HTTPException(404, "No sticker found for this QR, number or code.")
        if len(rows) > 1:
            raise HTTPException(409, "More than one old sticker has this code. Scan the QR instead.")
        d = rows[0]
        st = d.get("status")
        if d["id"] in seen:
            raise HTTPException(409, "The same sticker was scanned twice. Scan a different sticker for each place.")
        if d.get("void"):
            raise HTTPException(409, "This sticker is marked as void. Use another one.")
        if st == "printing":
            raise HTTPException(409, "This sticker is not ready: its box has not been received from the press.")
        if st == "assigned":
            raise HTTPException(409, "This sticker is already activated. Use another one.")
        if st == "blocked":
            raise HTTPException(409, "This sticker is blocked. Use another one.")
        if st == "sold" or d.get("sold_vendor_id"):
            raise HTTPException(409, f'This sticker is with {d.get("sold_to_vendor") or "a distributor"}. Use stickers from company stock.')
        if d.get("org_id"):
            raise HTTPException(409, "This sticker belongs to an organization. Use stickers from company stock.")
        want = d.get("intended_type")
        if want and want != product:
            raise HTTPException(409, f"This sticker is for a {want}, but the order is for a {product}.")
        seen.add(d["id"])
        stickers.append(d)
    wrong = check_sticker_count(product, doc.get("vehicle_type") if product == "vehicle" else None, len(stickers), sticker_total(stickers))
    if wrong:
        raise HTTPException(422, wrong)
    slot_keys = [k for k, _, _ in slots_for(product, doc.get("vehicle_type"))]
    first = stickers[0]
    now = now_utc()
    # Take the stickers first, each only if it is still in company stock: two orders can never get one sticker.
    for n, d in enumerate(stickers):
        res = await db.qr_inventory.update_one(
            {"id": d["id"], "status": "unclaimed", "hold_request_id": None},
            {"$set": {"status": "assigned", "assigned_to_user_id": doc.get("owner_id") or o.get("user_id"), "assigned_at": now,
                      "product_type": product, "order_id": oid, "online_order": True, "order_by_name": _who(admin),
                      "item_id": tid, "slot": slot_keys[n] if n < len(slot_keys) else "extra",
                      **({"linked_qr_id": first["qr_id"]} if n else {})}})
        if res.modified_count != 1:
            await _free_order_stickers(oid)
            raise HTTPException(409, "One of these stickers was just used somewhere else. Scan another one.")
    await _coll(product).update_one({"id": tid}, {"$set": {"qr_id": first["qr_id"], "sticker_code": first["serial_no"]}})
    await db.qr_orders.update_one({"id": oid}, {"$set": {
        "packet_serial": first["serial_no"], "packet_serials": [d["serial_no"] for d in stickers], "packet_box_no": first.get("box_no"),
        "sticker_code": first["serial_no"],
        "packet_prev": {"qr_id": doc.get("qr_id"), "sticker_code": doc.get("sticker_code"), "status": o.get("status"),
                        "order_sticker_code": o.get("sticker_code")}}})
    fresh = await db.qr_orders.find_one({"id": oid})
    await advance_order(fresh, "printed")
    booked = None
    try:
        from app.routers import shipping as ship_router
        booked = await ship_router.auto_book(oid, admin)
    except Exception:
        booked = None
    return {"ok": True, "packet_no": first["serial_no"], "serials": [d["serial_no"] for d in stickers], "box_no": first.get("box_no"),
            "sticker_count": sticker_total(stickers), "status": "printed", "courier_booked": bool(booked)}


@router.delete("/admin/orders/{oid}/packet")
async def order_remove_packet(oid: str, admin: dict = Depends(require_admin)):
    """Wrong stickers scanned: put them back in stock and give the order its own QR again. Only before the parcel is sent."""
    from app.routers.commerce import _coll, _order_target
    o = await db.qr_orders.find_one({"id": oid})
    if not o:
        raise HTTPException(404, "Order not found")
    serial = o.get("packet_serial")
    if not serial:
        raise HTTPException(409, "This order has no stock stickers.")
    if o.get("status") != "printed":
        raise HTTPException(409, "The parcel is already sent, so the stickers cannot be taken off this order.")
    if (o.get("shipment") or {}).get("awb"):
        raise HTTPException(409, "Cancel the courier booking first, then take the stickers off this order.")
    prev = o.get("packet_prev") or {}
    product, tid = _order_target(o)
    if tid and prev.get("qr_id"):
        upd: dict = {"$set": {"qr_id": prev["qr_id"]}}
        if prev.get("sticker_code"):
            upd["$set"]["sticker_code"] = prev["sticker_code"]
        else:
            upd["$unset"] = {"sticker_code": ""}
        await _coll(product).update_one({"id": tid}, upd)
    await _free_order_stickers(oid)
    back = prev.get("status") if prev.get("status") in OPEN_FOR_PACKET else "paid"
    tl = (o.get("timeline") or []) + [{"status": back, "at": now_utc()}]
    od: dict = {"$set": {"status": back, "timeline": tl}, "$unset": {"packet_serial": "", "packet_serials": "", "packet_box_no": "", "packet_prev": ""}}
    if prev.get("order_sticker_code"):
        od["$set"]["sticker_code"] = prev["order_sticker_code"]
    else:
        od["$unset"]["sticker_code"] = ""
    await db.qr_orders.update_one({"id": oid}, od)
    return {"ok": True, "packet_no": serial, "status": back}
