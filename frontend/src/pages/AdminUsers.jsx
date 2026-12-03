import { useEffect, useState, useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import api from "@/lib/api";
import Pager from "@/components/Pager";
import AdminModal from "@/components/AdminModal";
import CsvButton from "@/components/CsvButton";
import { inr, day } from "@/lib/money";
import { Users, Search, Ban, CheckCircle2, Loader2, UserX, Info } from "lucide-react";

const FILTERS = [
  { key: "", label: "All" },
  { key: "active30", label: "Active 30d" },
  { key: "live", label: "Live now" },
  { key: "new", label: "New (7d)" },
  { key: "paid", label: "Paid" },
  { key: "expiring", label: "Expiring" },
  { key: "suspended", label: "Suspended" },
  { key: "admin", label: "Admins" },
  // How the customer came (sent to the server as ?source=...).
  { key: "src:direct", label: "Direct online" },
  { key: "src:referral", label: "By referral" },
  { key: "src:dealer", label: "By distributor" },
];
const SOURCE = { direct: "Direct online", referral: "Referral", dealer: "Distributor" };

const th = { padding: "10px 10px", fontWeight: 700, fontSize: 11, textTransform: "uppercase", letterSpacing: ".05em", color: "var(--muted)", whiteSpace: "nowrap" };
const td = { padding: "12px 10px", whiteSpace: "nowrap" };

export default function AdminUsers() {
  const [params] = useSearchParams();
  const [users, setUsers] = useState([]);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState(params.get("status") || "");  // dashboard cards open a filtered list
  const [skip, setSkip] = useState(0);
  const [limit, setLimit] = useState(25);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [chain, setChain] = useState(null);     // referral chain of one user (pop-up)
  const [gone, setGone] = useState(null);       // deleted accounts (pop-up)
  const openGone = () => { setGone({ loading: true, items: [] }); api.get("/admin/account-deletions?limit=100").then((r) => setGone(r.data)).catch(() => setGone({ items: [], total: 0 })); };
  const openChain = (u) => { setChain({ loading: true, user: { name: u.name } }); api.get(`/admin/users/${u.id}/chain`).then((r) => setChain(r.data)).catch(() => setChain(null)); };

  const load = useCallback(async (query, st, sk, lim) => {
    setLoading(true);
    const p = new URLSearchParams();
    if (query) p.set("q", query);
    if (st && st.startsWith("src:")) p.set("source", st.slice(4)); else if (st) p.set("status", st);
    p.set("skip", sk); p.set("limit", lim);
    try {
      const r = (await api.get(`/admin/users?${p.toString()}`)).data;
      const rows = Array.isArray(r.results) ? r.results : [];
      setUsers(rows); setTotal(r.total ?? rows.length);
    } catch {
      setUsers([]); setTotal(0);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(q, status, skip, limit); /* eslint-disable-next-line */ }, []);

  const onSearch = (v) => { setQ(v); setSkip(0); load(v, status, 0, limit); };
  const onFilter = (st) => { setStatus(st); setSkip(0); load(q, st, 0, limit); };
  const toggleSuspend = async (u) => {
    await api.post(`/admin/users/${u.id}/suspend`, { suspended: !u.suspended });
    load(q, status, skip, limit);
  };

  return (
    <div className="page" data-testid="admin-users-page">
      <div className="container-nk" style={{ maxWidth: 1180, paddingTop: 20, paddingBottom: 60 }}>

        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 14, marginBottom: 18, flexWrap: "wrap" }}>
          <div>
            <h1 style={{ fontSize: 30, margin: 0, display: "inline-flex", alignItems: "center", gap: 10 }}><Users size={26} className="neon" /> All <span className="neon">users</span></h1>
            <p className="muted" style={{ margin: "5px 0 0", fontSize: 13.5 }}>{total} total · tap a name to open the full customer page</p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <CsvButton url="/admin/users/export.csv" filename="neksathi-users.csv" testid="admin-users-csv" />
            <button type="button" className="btn btn-ghost btn-sm" onClick={openGone} data-testid="admin-users-deleted"><UserX size={15} /> Deleted accounts</button>
          </div>
        </div>
        {params.get("deleted") === "1" && <div className="nk-banner ok" style={{ marginBottom: 14 }} data-testid="admin-users-deleted-msg"><Info size={18} /> <span>The account was deleted. A record is kept under Deleted accounts.</span></div>}

        <div className="glass" style={{ borderRadius: 18, overflow: "hidden" }}>
          {/* toolbar */}
          <div style={{ display: "flex", gap: 10, alignItems: "center", padding: "14px 16px", borderBottom: "1px solid var(--panel-brd)", flexWrap: "wrap" }}>
            <div style={{ flex: 1, minWidth: 220, display: "flex", alignItems: "center", gap: 9, background: "rgba(233,37,70,.06)", border: "1px solid var(--panel-brd)", borderRadius: 11, padding: "8px 12px" }}>
              <Search size={16} className="muted" />
              <input value={q} onChange={(e) => onSearch(e.target.value)} placeholder="Search name, email or phone…" data-testid="admin-users-search"
                style={{ border: "none", background: "none", outline: "none", color: "var(--text)", fontSize: 14, width: "100%" }} />
            </div>
            <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
              {FILTERS.map((f) => (
                <button key={f.key} onClick={() => onFilter(f.key)} data-testid={`admin-users-filter-${f.label.toLowerCase()}`}
                  className="pill" style={{ cursor: "pointer", border: `1px solid ${status === f.key ? "var(--accent)" : "var(--panel-brd)"}`,
                    background: status === f.key ? "rgba(233,37,70,.14)" : "transparent", color: status === f.key ? "var(--accent)" : "var(--muted)" }}>
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* table */}
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5 }}>
              <thead>
                <tr style={{ background: "rgba(233,37,70,.04)" }}>
                  <th style={th}>Name</th><th style={th}>Email</th><th style={th}>Phone</th><th style={th}>Came from</th><th style={th}>Plan</th><th style={th}>Valid till</th><th style={th}>Created</th><th style={th}>Vehicles</th><th style={th} className="nk-stick-end-2">Status</th><th style={th} className="nk-stick-end"></th>
                </tr>
              </thead>
              <tbody>
                {loading && users.length === 0 ? (
                  <tr><td style={{ ...td, textAlign: "center", padding: 30 }} colSpan={10}><Loader2 size={20} className="spin" /></td></tr>
                ) : users.length === 0 ? (
                  <tr><td style={{ ...td, textAlign: "center", padding: 30 }} colSpan={10}><span className="muted">No users match this filter.</span></td></tr>
                ) : users.map((u) => (
                  <tr key={u.id} data-testid={`user-row-${u.email || u.id}`} style={{ borderTop: "1px solid var(--panel-brd)" }}>
                    <td style={{ ...td, fontWeight: 700 }}><Link to={`/admin/users/${u.id}`} style={{ color: "inherit", textDecoration: "underline", textDecorationColor: "rgba(233,37,70,.45)", textUnderlineOffset: 3 }} data-testid={`admin-user-open-${u.id}`}>{u.name}</Link>{u.is_admin && <span className="pill pill-danger" style={{ marginLeft: 8, padding: "1px 7px", fontSize: 10 }}>admin</span>}</td>
                    <td style={{ ...td, maxWidth: 210, overflow: "hidden", textOverflow: "ellipsis" }} className="muted" title={u.email || undefined}>{u.email || "—"}</td>
                    <td style={td} className="muted">{u.phone || "—"}</td>
                    <td style={td}>{u.source ? (
                      <button type="button" className="tap-area" onClick={() => openChain(u)} data-testid={`admin-user-source-${u.id}`} title="See who referred this customer and whom they referred"
                        style={{ background: "none", border: 0, padding: 0, cursor: "pointer", color: "inherit", font: "inherit", textAlign: "left" }}>
                        <span className={`pill ${u.source === "referral" ? "pill-ok" : u.source === "dealer" ? "pill-info" : "pill-muted"}`} style={{ padding: "2px 9px" }}>{SOURCE[u.source] || u.source}</span>
                        {u.source_name && <span className="muted" style={{ fontSize: 12, marginLeft: 6 }}>{u.source_name}</span>}
                      </button>) : <span className="muted">—</span>}</td>
                    <td style={td}>{u.plan_name ? <span className="pill pill-info" style={{ padding: "2px 9px" }}>{u.plan_name}</span> : <span className="muted">—</span>}</td>
                    <td style={td} className="muted">{u.plan_expires_at ? new Date(u.plan_expires_at).toLocaleDateString() : "—"}</td>
                    <td style={td} className="muted">{u.created_at ? new Date(u.created_at).toLocaleDateString() : "—"}</td>
                    <td style={td}>{u.vehicles}</td>
                    <td style={td} className="nk-stick-end-2">{u.suspended ? <span style={{ color: "var(--danger)", fontWeight: 700 }}>Suspended</span> : <span style={{ color: "var(--ok)", fontWeight: 700 }}>Active</span>}</td>
                    <td style={td} className="nk-stick-end">
                      {!u.is_admin && (
                        <button className="btn btn-ghost btn-sm" style={{ width: "100%", justifyContent: "center", paddingLeft: 8, paddingRight: 8 }} onClick={() => toggleSuspend(u)} data-testid={`suspend-${u.email || u.id}`}>
                          {u.suspended ? <><CheckCircle2 size={14} /> Reactivate</> : <><Ban size={14} color="#ff3b5c" /> Suspend</>}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ padding: "10px 16px", borderTop: "1px solid var(--panel-brd)" }}>
            <Pager skip={skip} limit={limit} total={total}
              onSkip={(ns) => { setSkip(ns); load(q, status, ns, limit); }}
              onLimit={(nl) => { setLimit(nl); setSkip(0); load(q, status, 0, nl); }} />
          </div>
        </div>
      </div>
      {gone && (
        <AdminModal title="Deleted accounts" sub={gone.loading ? "Loading…" : `${gone.total || 0} in all. Name, number and email are not kept — only the last 4 digits.`} onClose={() => setGone(null)} testid="gone-modal" width={560}>
          {!gone.loading && (gone.items.length === 0 ? <p className="muted" style={{ fontSize: 13.5 }} data-testid="gone-empty">No account has been deleted.</p> : gone.items.map((g) => (
            <div className="nk-ledger-row" key={g.id} data-testid={`gone-${g.id}`}>
              <div className="what"><b>{g.phone_masked || g.email_masked || "Account"}</b>
                <small>{g.by === "admin" ? `Deleted by ${g.by_name || "admin"}` : "Deleted by the customer"}{g.reason ? ` · ${g.reason}` : ""}</small>
                <small>{g.vehicles} vehicle{g.vehicles === 1 ? "" : "s"} · {g.tags} tag{g.tags === 1 ? "" : "s"} · {g.orders} order{g.orders === 1 ? "" : "s"}{g.wallet_balance_paise > 0 ? ` · wallet had ${inr(g.wallet_balance_paise)}` : ""} · joined {day(g.joined_at)}</small></div>
              <div className="amt"><small>{day(g.deleted_at)}</small></div>
            </div>
          )))}
        </AdminModal>
      )}
          {chain && (
        <AdminModal title={chain.user?.name || "Customer"} sub={chain.loading ? "Loading…" : `Came: ${SOURCE[chain.source] || chain.source}${chain.user?.referral_code ? ` · code ${chain.user.referral_code}` : ""}`} onClose={() => setChain(null)} testid="chain-modal" width={480}>
          {!chain.loading && (
            <div data-testid="chain-body">
              <div className="nk-kv" style={{ marginBottom: 12 }}>
                <div><b style={{ fontSize: 15 }}>{chain.referred_by ? chain.referred_by.name : chain.dealer ? chain.dealer.name : "Nobody"}</b><small>{chain.referred_by ? "Referred by" : chain.dealer ? "Activated by distributor" : "Joined on their own"}</small></div>
                <div><b style={{ fontSize: 15 }}>{inr(chain.wallet_balance_paise)}</b><small>Wallet balance</small></div>
                <div><b style={{ fontSize: 15 }}>{inr(chain.earned_paise)}</b><small>Earned from referrals</small></div>
              </div>
              <h3 style={{ fontSize: 15, marginBottom: 4 }}>People this customer referred ({chain.referred.length})</h3>
              {chain.referred.length === 0 ? <p className="muted" style={{ fontSize: 13 }}>Nobody yet.</p> : chain.referred.map((f) => (
                <div className="nk-ledger-row" key={f.id}>
                  <div className="what"><b>{f.name}</b><small>{f.phone || "—"} · joined {day(f.joined_at)}</small></div>
                  <div className="amt"><span className={`pill ${f.reward_paise > 0 ? "pill-ok" : f.bought ? "pill-info" : "pill-muted"}`}>{f.reward_paise > 0 ? `Reward ${inr(f.reward_paise)}` : f.bought ? "Plan bought" : "Joined"}</span></div>
                </div>
              ))}
            </div>
          )}
        </AdminModal>
      )}
    </div>
  );
}
