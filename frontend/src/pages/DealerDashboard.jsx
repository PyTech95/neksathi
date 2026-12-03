import { useEffect, useState, useCallback } from "react";
import { Link, useNavigate } from "react-router-dom";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { Store, QrCode, PackageCheck, PackageOpen, Ban, Smartphone, LogOut, Users, Wallet, AlertTriangle, Network, Boxes, Settings as SettingsIcon } from "lucide-react";
import QuickTiles from "@/components/QuickTiles";
import DealerApprovals from "@/components/DealerApprovals";
import { inr as rupee } from "@/lib/money";

const STATUS_LABEL = { sold: "Available", assigned: "Activated", blocked: "Blocked", unclaimed: "Available" };
const STATUS_COLOR = { sold: "#e92546", assigned: "#10b981", blocked: "#ff3b5c", unclaimed: "#e92546" };

function Stat({ icon, label, value, color }) {
  return <div className="glass card-pad" data-testid={`dealer-stat-${label}`}><div style={{ color }}>{icon}</div><div className="stat-num">{value ?? 0}</div><div className="muted" style={{ fontSize: 13 }}>{label}</div></div>;
}

export default function DealerDashboard() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const [me, setMe] = useState(null);
  const [inv, setInv] = useState([]);
  const [statusF, setStatusF] = useState("");
  const [q, setQ] = useState("");
  const [deactivated, setDeactivated] = useState(false);
  const [wallet, setWallet] = useState(null);
  const [myBoxes, setMyBoxes] = useState(null);
  const loadMoney = useCallback(() => {
    api.get("/dealer/wallet").then((r) => setWallet(r.data)).catch(() => {});
    api.get("/dealer/boxes").then((r) => setMyBoxes(r.data)).catch(() => {});
  }, []);
  useEffect(() => { loadMoney(); }, [loadMoney]);

  const isDeact = (e) => e?.response?.status === 403 && /deactiv/i.test(e?.response?.data?.detail || "");

  const loadInv = useCallback(async (status = statusF, query = q) => {
    const p = new URLSearchParams();
    if (status) p.set("status", status);
    if (query) p.set("q", query);
    try { setInv((await api.get(`/dealer/inventory?${p.toString()}`)).data.items); }
    catch (e) { if (isDeact(e)) setDeactivated(true); }
  }, [statusF, q]);

  useEffect(() => { api.get("/dealer/me").then((r) => setMe(r.data)).catch((e) => { if (isDeact(e)) setDeactivated(true); }); loadInv(); }, [loadInv]);

  if (deactivated) return (
    <div className="page" data-testid="dealer-deactivated"><div className="container-nk" style={{ maxWidth: 560 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <span className="chip"><Store size={13} /> Distributor portal</span>
        <button className="btn btn-ghost btn-sm" data-testid="dealer-logout" onClick={() => { logout(); nav("/"); }}><LogOut size={15} /> Logout</button>
      </div>
      <div className="glass card-pad" style={{ padding: 34, marginTop: 24, textAlign: "center", border: "1px solid rgba(255,59,92,.5)" }}>
        <Ban size={52} color="#ff3b5c" />
        <h2 style={{ fontSize: 24, marginTop: 14 }}>Your account has been deactivated</h2>
        <p className="muted" style={{ marginTop: 8 }}>You can log in, but you can't scan or assign QR codes right now. Please contact the admin to reactivate your account.</p>
      </div>
    </div></div>
  );

  return (
    <div className="page" data-testid="dealer-page">
      <div className="container-nk">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
          <span className="chip"><Store size={13} /> Distributor portal</span>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span className="muted" style={{ fontSize: 13 }}>{user?.name || user?.email}</span>
            <button className="btn btn-ghost btn-sm" data-testid="dealer-logout" onClick={() => { logout(); nav("/"); }}><LogOut size={15} /> Logout</button>
          </div>
        </div>
        <h1 style={{ fontSize: 34, marginTop: 12 }}>{me?.vendor?.name || "Dealer"} <span className="neon">stock</span></h1>
        <p className="muted" style={{ marginBottom: 16 }}>{me?.vendor?.city ? `${me.vendor.city} · ` : ""}Your QR sticker inventory.</p>
        {/* customers who scanned this distributor's stickers and wait for a yes or a no */}
        <DealerApprovals onChange={() => { loadMoney(); loadInv(); api.get("/dealer/me").then((r) => setMe(r.data)).catch(() => {}); }} />
        <QuickTiles title="What do you want to do?" testid="dealer-quick" tiles={[
          { to: "/dealer/assign", Icon: Smartphone, title: "Sell to a customer", sub: "Vehicle QR, tag QR or a safety service", primary: true, tid: "dealer-assign-btn" },
          { to: "/dealer/customers", Icon: Users, title: "My customers", sub: "Who bought, plan and days left", tid: "dealer-customers-btn" },
          { to: "/dealer/wallet", Icon: Wallet, title: "My wallet", sub: "Balance, recharge, commission", tid: "dealer-wallet-btn" },
          ...(wallet && !wallet.is_sub ? [{ to: "/dealer/subs", Icon: Network, title: "Sub-distributors", sub: "Your team and their sales", tid: "dealer-subs-btn" }] : []),
          { to: "/dealer/profile", Icon: SettingsIcon, title: "Settings", sub: "Profile, language, password", tid: "dealer-settings-btn" },
        ]} />

        {me && (me.stock?.available ?? 0) === 0 && (
          <div className="nk-banner" style={{ marginBottom: 16 }} data-testid="dealer-no-stock">
            <AlertTriangle size={18} />
            <span><b>You have no unused sticker.</b> Ask the company for QR stickers to sell vehicle and tag QR. You can still sell a safety service: it needs no sticker.</span>
          </div>
        )}

        {wallet && (wallet.enabled || wallet.balance_paise > 0) && (
          <Link to="/dealer/wallet" className="glass card-pad" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", padding: 18, marginBottom: 16, textDecoration: "none", color: "inherit", borderColor: wallet.low_balance ? "#e92546" : undefined }} data-testid="dealer-wallet-card">
            <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
              <div className="brand-badge" style={{ width: 42, height: 42, borderRadius: 12 }}><Wallet size={20} /></div>
              <div><div className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>Wallet balance</div><div className="stat-num" style={{ fontSize: 26 }}>{rupee(wallet.balance_paise)}</div></div>
            </div>
            <div style={{ textAlign: "right" }}>
              {wallet.low_balance
                ? <span className="pill pill-danger"><AlertTriangle size={12} /> Low balance, recharge now</span>
                : <span className="pill pill-info">Commission {wallet.commission_pct}%</span>}
              <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>Earned {rupee(wallet.commission_paise)} · open wallet</div>
            </div>
          </Link>
        )}
        <div className="grid grid-4" style={{ marginBottom: 22 }}>
          <Stat icon={<QrCode size={22} />} label="Assigned" value={me?.stock?.assigned_total} color="#ff4d67" />
          <Stat icon={<PackageOpen size={22} />} label="Available" value={me?.stock?.available} color="#e92546" />
          <Stat icon={<PackageCheck size={22} />} label="Activated" value={me?.stock?.activated} color="#10b981" />
          <Stat icon={<Ban size={22} />} label="Blocked" value={me?.stock?.blocked} color="#ff3b5c" />
        </div>

        {myBoxes && myBoxes.boxes.some((x) => x.box_no) && (
          <div className="glass card-pad" style={{ padding: 22, marginBottom: 18 }} data-testid="dealer-boxes">
            <h2 style={{ fontSize: 20 }}><Boxes size={18} style={{ verticalAlign: "-3px" }} /> My boxes</h2>
            <p className="muted" style={{ fontSize: 13, margin: "4px 0 12px" }}>Every sticker has its own QR. A car takes any two stickers (front and back); a bike may add a third for the helmet. Only stickers from your boxes can be activated by you.{myBoxes.waiting > 0 ? ` ${myBoxes.waiting} ${myBoxes.waiting === 1 ? "sticker is" : "stickers are"} waiting for your approval.` : ""}</p>
            <div style={{ display: "grid", gap: 8 }}>
              {myBoxes.boxes.map((x) => (
                <div key={x.box_no || "loose"} className="glass" style={{ padding: "10px 14px", borderRadius: 14, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", opacity: x.left ? 1 : 0.65 }} data-testid={`dealer-box-${x.box_no || "loose"}`}>
                  <div style={{ minWidth: 0 }}>
                    <b>{x.box_no || "Loose stickers (no box)"}</b>{x.box_blocked && <span className="pill pill-danger" style={{ marginLeft: 8 }}>Blocked</span>}
                    <div className="muted" style={{ fontSize: 12.5 }}>{[x.product_subtype, x.sticker_count > 1 ? `one QR on ${x.sticker_count} stickers` : null, `${x.total} ${x.total === 1 ? "sticker" : "stickers"}`].filter(Boolean).join(" · ")}</div>
                  </div>
                  <div style={{ textAlign: "right", fontSize: 13.5 }}><b style={{ color: x.left ? "#e92546" : "var(--muted)" }}>{x.left} left</b> <span className="muted">· {x.sold} used</span></div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="glass card-pad" style={{ padding: 22 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
            <h2 style={{ fontSize: 20 }}>My QR codes</h2>
            <div style={{ display: "flex", gap: 8 }}>
              <select className="input" style={{ maxWidth: 160 }} value={statusF} onChange={(e) => { setStatusF(e.target.value); loadInv(e.target.value, q); }} data-testid="dealer-status-filter">
                <option value="">All</option><option value="sold">Available</option><option value="assigned">Activated</option><option value="blocked">Blocked</option>
              </select>
              <input className="input" style={{ maxWidth: 200 }} placeholder="Search serial" value={q} onChange={(e) => { setQ(e.target.value); loadInv(statusF, e.target.value); }} data-testid="dealer-search" />
            </div>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead><tr style={{ textAlign: "left", color: "var(--muted)" }}><th style={th}>Serial</th><th style={th}>Status</th><th style={th}>Sold at</th></tr></thead>
              <tbody>
                {inv.length === 0 && <tr><td style={td} colSpan={3} className="muted">No QR codes assigned to you yet.</td></tr>}
                {inv.map((d) => (
                  <tr key={d.id} style={{ borderTop: "1px solid rgba(179,18,47,.12)" }} data-testid={`dealer-inv-${d.serial_no}`}>
                    <td style={td}><b>{d.serial_no}</b></td>
                    <td style={td}><span style={{ color: STATUS_COLOR[d.status], fontWeight: 700 }}>{STATUS_LABEL[d.status] || d.status}</span></td>
                    <td style={td} className="muted">{d.sold_at ? new Date(d.sold_at).toLocaleDateString() : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
const th = { padding: "8px 10px", fontWeight: 600, fontSize: 12, textTransform: "uppercase", letterSpacing: ".04em" };
const td = { padding: "12px 10px" };
