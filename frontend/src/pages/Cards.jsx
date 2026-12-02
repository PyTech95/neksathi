import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "@/lib/api";
import "@/styles/card.css";
import { ArrowLeft, Plus, QrCode, Pencil, IdCard } from "lucide-react";

const TILE = [
  "linear-gradient(135deg,#E23A57,#B20E30)",
  "linear-gradient(135deg,#3b82f6,#1e40af)",
  "linear-gradient(135deg,#25b267,#0c7c42)",
  "linear-gradient(135deg,#f59e0b,#b45309)",
  "linear-gradient(135deg,#8b5cf6,#6d28d9)",
];

export default function Cards() {
  const nav = useNavigate();
  const [cards, setCards] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let on = true;
    api.get("/cards").then((r) => { if (on) setCards(Array.isArray(r.data) ? r.data : []); }).catch(() => {}).finally(() => on && setLoading(false));
    return () => { on = false; };
  }, []);

  return (
    <div className="nkc">
      <div className="nkc-app" data-testid="cards-page">
        <div className="nkc-bar">
          <button className="bk" onClick={() => nav(-1)} aria-label="Back"><ArrowLeft size={18} /></button>
          <h1>My Cards {cards.length > 0 && <span className="count">({cards.length})</span>}</h1>
        </div>

        <button className="nkc-newbtn" onClick={() => nav("/card/new")} data-testid="add-card-btn">
          <Plus size={19} /> Create New Card
        </button>

        {loading ? (
          <div className="nkc-center"><div className="nkc-spin" /></div>
        ) : cards.length === 0 ? (
          <div className="nkc-empty" data-testid="empty-cards">
            <IdCard size={42} color="#D81E40" />
            <h3 style={{ fontSize: 19, margin: "12px 0 6px", color: "#17171F" }}>No cards yet</h3>
            <p>Make your first digital card. Anyone who scans its QR sees your mini website.</p>
          </div>
        ) : (
          cards.map((c, i) => {
            const title = c.business_name || c.company || c.display_name || "Card";
            const sub = [c.display_name, c.role || c.title].filter(Boolean).join(" · ");
            const draft = c.status === "draft";
            return (
              <div key={c.id} className="nkc-citem" onClick={() => nav(`/card/${c.id}`)} data-testid={`card-item-${c.id}`} style={{ cursor: "pointer" }}>
                <div className="nkc-clogo" style={{ background: TILE[i % TILE.length] }}>
                  {(title[0] || "?").toUpperCase()}
                </div>
                <div className="nkc-cmain">
                  <div className="nkc-cname">{title}</div>
                  {sub && <div className="nkc-csub">{sub}</div>}
                  <div className="nkc-cmeta"><span className={`dot${draft ? " draft" : ""}`} />{draft ? "Draft · not published" : `Active · /c/${c.qr_id?.slice(0, 8) || ""}`}</div>
                </div>
                <div className="nkc-cright">
                  {c.new_inquiries > 0 && <span className="nkc-ibadge" data-testid={`card-badge-${c.id}`}>{c.new_inquiries} new</span>}
                  <div style={{ display: "flex", gap: 6 }}>
                    <button className="nkc-mi" title="QR" onClick={(e) => { e.stopPropagation(); nav(`/card/${c.id}?tab=qr`); }} data-testid={`card-qr-${c.id}`}><QrCode size={15} /></button>
                    <button className="nkc-mi" title="Edit" onClick={(e) => { e.stopPropagation(); nav(`/card/${c.id}`); }} data-testid={`card-edit-${c.id}`}><Pencil size={15} /></button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
