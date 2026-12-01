import { useEffect, useState, useCallback, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import api from "@/lib/api";
import {
  ResponsiveContainer, ComposedChart, LineChart, BarChart, Line, Bar, Area, AreaChart,
  XAxis, YAxis, CartesianGrid, Tooltip,
} from "recharts";
import {
  Users, Car, Bell, ShieldAlert, Siren, Video, Download, Filter, QrCode, Store, BellRing,
  CreditCard, Inbox, Mail, Building2, Phone, MessageSquare, HardDrive, Truck, Tags as TagsIcon,
  Smartphone, RefreshCw, LayoutGrid, Radio, UserPlus, Wallet, Clock, MapPin, X, TriangleAlert,
  PackageCheck, FileWarning, LifeBuoy,
} from "lucide-react";

const RED = "#e92546";
const money = (paise) => "₹" + Math.round((paise || 0) / 100).toLocaleString("en-IN");

// Build a continuous list of the last n IST-ish day strings (YYYY-MM-DD).
function dayKeys(n) {
  const out = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400000);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}
const short = (day) => day.slice(5);  // MM-DD

const ALERT_KEYS = [
  ["emergency", "#ff3b5c"], ["wrong_parking", "#f5a524"], ["theft", "#e92546"], ["fire", "#f97316"],
  ["towing", "#a855f7"], ["speed_alert", "#38bdf8"], ["accident", "#fb7185"], ["sos_video", "#34d399"],
  ["found", "#22c55e"], ["card_message", "#c084fc"],
];

function Stat({ icon, label, value, sub, color, onClick, testid }) {
  return (
    <div className={`glass card-pad${onClick ? " glass-hover" : ""}`} data-testid={testid || `stat-${label}`}
      onClick={onClick} style={onClick ? { cursor: "pointer" } : undefined}>
      <div style={{ color, marginBottom: 8 }}>{icon}</div>
      <div className="stat-num" style={{ fontSize: 26 }}>{value ?? "—"}</div>
      <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>{label}</div>
      {sub && <div className="muted" style={{ fontSize: 11, marginTop: 4, opacity: .85 }}>{sub}</div>}
    </div>
  );
}

const LINKS = [
  ["/admin/qr", QrCode, "Car QR"], ["/admin/dealers", Store, "Dealers"], ["/admin/incidents", BellRing, "Incidents"],
  ["/admin/plans", CreditCard, "Vehicle plans"], ["/admin/tag-plans", TagsIcon, "Tag plans"], ["/admin/orders", Truck, "QR orders"],
  ["/admin/support", Inbox, "Support"], ["/admin/contacts", Mail, "Enquiries"], ["/admin/orgs", Building2, "Organizations"],
  ["/admin/calls", Phone, "Call logs"], ["/admin/comms", MessageSquare, "Delivery"], ["/admin/integrations", HardDrive, "Integrations"],
  ["/admin/otp-settings", Smartphone, "OTP / SMS"], ["/admin/intruder", ShieldAlert, "Intruder"],
];

const th = { padding: "8px 10px", fontWeight: 600, fontSize: 12, textTransform: "uppercase", letterSpacing: ".04em" };
const td = { padding: "12px 10px" };
const chartBox = { background: "var(--panel, rgba(20,20,38,.5))", border: "1px solid var(--panel-brd)", borderRadius: 16, padding: 16 };
const axis = { fontSize: 11, fill: "var(--muted)" };

export default function Admin() {
  const nav = useNavigate();
  const [data, setData] = useState(null);
  const [inbox, setInbox] = useState({ open_tickets: 0, new_enquiries: 0 });
  const [range, setRange] = useState(30);
  const [updated, setUpdated] = useState(null);
  const [showLinks, setShowLinks] = useState(false);
  const [sosList, setSosList] = useState(null);     // null = closed; [] = loaded
  // alerts table
  const [alerts, setAlerts] = useState([]);
  const [aType, setAType] = useState("");
  const [aDays, setADays] = useState(30);
  const [aq, setAq] = useState("");
  const [exporting, setExporting] = useState(false);
  const timer = useRef(null);

  const loadDashboard = useCallback(async () => {
    try {
      const r = (await api.get("/admin/dashboard")).data;
      setData(r); setUpdated(new Date());
    } catch { /* keep previous */ }
  }, []);

  const loadAlerts = useCallback(async (type = aType, days = aDays, query = aq) => {
    const p = new URLSearchParams();
    if (type) p.set("type", type);
    p.set("days", days);
    if (query) p.set("q", query);
    try { setAlerts((await api.get(`/admin/alerts?${p.toString()}`)).data.results || []); }
    catch { setAlerts([]); }
  }, [aType, aDays, aq]);

  useEffect(() => {
    loadDashboard();
    loadAlerts();
    api.get("/admin/inbox/summary").then((r) => setInbox(r.data)).catch(() => {});
    timer.current = setInterval(loadDashboard, 60000);   // auto-refresh every 60s
    return () => { if (timer.current) clearInterval(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openSos = async () => {
    setSosList([]);
    try { setSosList((await api.get("/admin/sos-events?days=30&limit=100")).data.results || []); }
    catch { setSosList([]); }
  };

  const exportCSV = async () => {
    setExporting(true);
    try {
      const p = new URLSearchParams();
      if (aType) p.set("type", aType);
      p.set("days", aDays);
      const res = await api.get(`/admin/alerts/export?${p.toString()}`, { responseType: "blob" });
      const url = URL.createObjectURL(new Blob([res.data], { type: "text/csv" }));
      const a = document.createElement("a");
      a.href = url; a.download = `neksaathi-alerts-${aDays}d.csv`; a.click();
      URL.revokeObjectURL(url);
    } finally { setExporting(false); }
  };

  const u = data?.user_numbers, b = data?.business, s = data?.safety;
  const activeSos = data?.active_sos || [];

  // ---- chart data ----
  const keys = dayKeys(range);
  const seriesBy = (rows, valKey = "n") => {
    const m = {}; (rows || []).forEach((r) => { m[r._id?.day] = r[valKey] || 0; });
    return keys.map((day) => ({ day: short(day), v: m[day] || 0 }));
  };
  const newUsers = seriesBy(data?.charts?.new_users);
  const activeUsers = seriesBy(data?.charts?.active_users);
  const alertsByDay = (() => {
    const m = {}; keys.forEach((day) => { m[day] = { day: short(day) }; ALERT_KEYS.forEach(([k]) => (m[day][k] = 0)); });
    (data?.charts?.alerts || []).forEach((r) => { const d = r._id?.day, k = r._id?.k; if (m[d] && k != null) m[d][k] = (m[d][k] || 0) + (r.n || 0); });
    return keys.map((day) => m[day]);
  })();
  const ordersRevenue = (() => {
    const o = {}; (data?.charts?.orders || []).forEach((r) => (o[r._id?.day] = r.n || 0));
    const rev = {}; (data?.charts?.revenue || []).forEach((r) => (rev[r._id?.day] = Math.round((r.paise || 0) / 100)));
    return keys.map((day) => ({ day: short(day), orders: o[day] || 0, revenue: rev[day] || 0 }));
  })();

  return (
    <div className="page" data-testid="admin-page">
      <div className="container-nk">
        {/* Active SOS banner */}
        {activeSos.length > 0 && (
          <div className="glass card-pad" data-testid="active-sos-banner" onClick={openSos}
            style={{ cursor: "pointer", marginBottom: 18, border: "1.5px solid #ff3b5c", background: "rgba(255,59,92,.12)", display: "flex", alignItems: "center", gap: 12 }}>
            <Siren size={24} color="#ff3b5c" />
            <div style={{ flex: 1 }}>
              <b style={{ color: "#ff8fa3" }}>{activeSos.length} active SOS right now</b>
              <div className="muted" style={{ fontSize: 12.5 }}>{activeSos.slice(0, 3).map((x) => x.user_name).join(", ")}{activeSos.length > 3 ? "…" : ""} · tap to view</div>
            </div>
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 12, marginBottom: 18 }}>
          <div>
            <span className="chip">Super admin</span>
            <h1 style={{ fontSize: 30, marginTop: 10 }}>Console <span className="neon">dashboard</span></h1>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span className="muted" style={{ fontSize: 12 }} data-testid="updated-at">{updated ? `Updated ${updated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "Loading…"}</span>
            <button className="btn btn-ghost btn-sm" onClick={loadDashboard} data-testid="refresh-btn"><RefreshCw size={15} /> Refresh</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setShowLinks((v) => !v)} data-testid="toggle-links"><LayoutGrid size={15} /> Sections</button>
          </div>
        </div>

        {/* Compact 14-link menu */}
        {showLinks && (
          <div className="glass card-pad" data-testid="section-links" style={{ marginBottom: 20, display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(130px,1fr))", gap: 8 }}>
            {LINKS.map(([to, Ico, label]) => (
              <Link key={to} to={to} className="glass glass-hover" data-testid={`link-${to}`} style={{ textDecoration: "none", color: "inherit", padding: "10px 12px", borderRadius: 11, display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 600 }}>
                <Ico size={16} color={RED} /> {label}
                {to === "/admin/support" && inbox.open_tickets ? <span style={{ marginLeft: "auto", background: "#ff3b5c", color: "#fff", borderRadius: 999, padding: "0 7px", fontSize: 11 }}>{inbox.open_tickets}</span> : null}
              </Link>
            ))}
          </div>
        )}

        {/* ---- Row 1: User numbers ---- */}
        <h2 style={{ fontSize: 16, margin: "6px 0 10px", color: "var(--muted)" }}>Users</h2>
        <div className="grid grid-4 admin-cards" style={{ marginBottom: 22 }}>
          <Stat icon={<Users size={20} />} label="Total users" value={u?.total} color={RED} testid="card-total" onClick={() => nav("/admin/users")} />
          <Stat icon={<Radio size={20} />} label="Live now" value={u?.live} sub="online in last 5 min" color="#34d399" testid="card-live" onClick={() => nav("/admin/users?status=live")} />
          <Stat icon={<Clock size={20} />} label="Active (30d)" value={u?.active?.m30} sub={`7d ${u?.active?.d7 ?? "—"} · today ${u?.active?.today ?? "—"}`} color="#38bdf8" testid="card-active" onClick={() => nav("/admin/users?status=active30")} />
          <Stat icon={<Siren size={20} />} label="SOS users" value={u?.sos?.all} sub={`now ${u?.sos?.active ?? 0} · today ${u?.sos?.today ?? 0} · 30d ${u?.sos?.m30 ?? 0}`} color="#ff3b5c" testid="card-sos" onClick={openSos} />
          <Stat icon={<UserPlus size={20} />} label="New users" value={u?.new?.d7} sub={`today ${u?.new?.today ?? 0} · last 7 days`} color="#f5a524" testid="card-new" onClick={() => nav("/admin/users?status=new")} />
          <Stat icon={<CreditCard size={20} />} label="Paid users" value={u?.paid} sub="with an active plan" color="#22c55e" testid="card-paid" onClick={() => nav("/admin/users?status=paid")} />
          <Stat icon={<TriangleAlert size={20} />} label="Expiring soon" value={u?.expiring} sub="plan ends in 30 days" color="#fb923c" testid="card-expiring" onClick={() => nav("/admin/users?status=expiring")} />
          <Stat icon={<ShieldAlert size={20} />} label="Suspended" value={u?.suspended} color="#a1a1aa" testid="card-suspended" onClick={() => nav("/admin/users?status=suspended")} />
        </div>

        {/* ---- Row 2: Business ---- */}
        <h2 style={{ fontSize: 16, margin: "6px 0 10px", color: "var(--muted)" }}>Business</h2>
        <div className="grid grid-4 admin-cards" style={{ marginBottom: 22 }}>
          <Stat icon={<Car size={20} />} label="Vehicles" value={b?.vehicles} color="#ff4d67" />
          <Stat icon={<TagsIcon size={20} />} label="Tags" value={b?.tags} color="#f59e0b" />
          <Stat icon={<CreditCard size={20} />} label="Active plans" value={b?.active_plans} color="#34d399" />
          <Stat icon={<Wallet size={20} />} label="Revenue (month)" value={b ? money(b.revenue?.month_paise) : "—"} sub={b ? `today ${money(b.revenue?.today_paise)}` : ""} color="#22c55e" />
          <Stat icon={<Store size={20} />} label="Active dealers" value={b?.active_dealers} color="#c084fc" onClick={() => nav("/admin/dealers")} />
          <Stat icon={<Truck size={20} />} label="Orders to ship" value={b ? (b.orders?.paid + b.orders?.generating + b.orders?.printed + b.orders?.shipped + b.orders?.out_for_delivery) : "—"}
            sub={b ? `paid ${b.orders.paid} · print ${b.orders.printed} · ship ${b.orders.shipped}` : ""} color="#ff8fa3" onClick={() => nav("/admin/orders")} />
          <Stat icon={<PackageCheck size={20} />} label="QR available" value={b?.qr_stock?.available} sub={b ? `dealers ${b.qr_stock.with_dealers} · activated ${b.qr_stock.activated}` : ""} color="#38bdf8" onClick={() => nav("/admin/qr")} />
          <Stat icon={<QrCode size={20} />} label="QR blocked" value={b?.qr_stock?.blocked} color="#a1a1aa" onClick={() => nav("/admin/qr")} />
        </div>

        {/* ---- Row 3: Safety & system ---- */}
        <h2 style={{ fontSize: 16, margin: "6px 0 10px", color: "var(--muted)" }}>Safety &amp; system (last 24h / today)</h2>
        <div className="grid grid-4 admin-cards" style={{ marginBottom: 26 }}>
          <Stat icon={<Bell size={20} />} label="Alerts 24h" value={s?.alerts_24h_total} sub={s ? `SOS ${s.alerts_24h_by_type?.emergency ?? 0} · parking ${s.alerts_24h_by_type?.wrong_parking ?? 0}` : ""} color="#f5a524" />
          <Stat icon={<FileWarning size={20} />} label="Open incidents" value={s?.open_incidents} color="#fb7185" onClick={() => nav("/admin/incidents")} />
          <Stat icon={<ShieldAlert size={20} />} label="Intruder today" value={s?.intruder_today} color="#ff3b5c" onClick={() => nav("/admin/intruder")} />
          <Stat icon={<LifeBuoy size={20} />} label="Open tickets" value={s?.open_tickets} color="#38bdf8" onClick={() => nav("/admin/support")} />
          <Stat icon={<MessageSquare size={20} />} label="Messages failed" value={s?.msgs_failed_today} sub="today" color="#f97316" onClick={() => nav("/admin/comms")} />
          <Stat icon={<Phone size={20} />} label="Calls today" value={s?.calls_today} color="#34d399" onClick={() => nav("/admin/calls")} />
          <Stat icon={<Video size={20} />} label="SOS videos" value={s?.alerts_24h_by_type?.sos_video} sub="24h" color="#e92546" />
          <Stat icon={<MapPin size={20} />} label="Found scans" value={s?.alerts_24h_by_type?.found} sub="24h" color="#22c55e" />
        </div>

        {/* ---- Charts ---- */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
          <h2 style={{ fontSize: 18 }}>Trends</h2>
          <div style={{ display: "inline-flex", gap: 4, background: "rgba(255,255,255,.05)", borderRadius: 999, padding: 4 }} data-testid="range-switch">
            {[[1, "Today"], [7, "7 days"], [30, "30 days"]].map(([v, l]) => (
              <button key={v} onClick={() => setRange(v)} data-testid={`range-${v}`}
                style={{ border: "none", cursor: "pointer", fontSize: 12.5, fontWeight: 700, padding: "5px 13px", borderRadius: 999, background: range === v ? "linear-gradient(100deg,#b3122f,#e92546)" : "transparent", color: range === v ? "#fff" : "var(--muted)" }}>{l}</button>
            ))}
          </div>
        </div>
        <div className="grid grid-2" style={{ marginBottom: 26, gap: 16 }}>
          <div style={chartBox}>
            <div className="muted" style={{ fontSize: 12.5, marginBottom: 8, fontWeight: 700 }}>New users / day</div>
            <ResponsiveContainer width="100%" height={200}>
              <AreaChart data={newUsers}><CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,.07)" /><XAxis dataKey="day" tick={axis} /><YAxis allowDecimals={false} tick={axis} width={28} /><Tooltip contentStyle={{ background: "#14121f", border: "1px solid #3a2030", borderRadius: 10, fontSize: 12 }} /><Area type="monotone" dataKey="v" name="New" stroke={RED} fill="rgba(233,37,70,.25)" /></AreaChart>
            </ResponsiveContainer>
          </div>
          <div style={chartBox}>
            <div className="muted" style={{ fontSize: 12.5, marginBottom: 8, fontWeight: 700 }}>Active users / day</div>
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={activeUsers}><CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,.07)" /><XAxis dataKey="day" tick={axis} /><YAxis allowDecimals={false} tick={axis} width={28} /><Tooltip contentStyle={{ background: "#14121f", border: "1px solid #3a2030", borderRadius: 10, fontSize: 12 }} /><Line type="monotone" dataKey="v" name="Active" stroke="#38bdf8" strokeWidth={2} dot={false} /></LineChart>
            </ResponsiveContainer>
          </div>
          <div style={chartBox}>
            <div className="muted" style={{ fontSize: 12.5, marginBottom: 8, fontWeight: 700 }}>Alerts / day by type</div>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={alertsByDay}><CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,.07)" /><XAxis dataKey="day" tick={axis} /><YAxis allowDecimals={false} tick={axis} width={28} /><Tooltip contentStyle={{ background: "#14121f", border: "1px solid #3a2030", borderRadius: 10, fontSize: 12 }} />{ALERT_KEYS.map(([k, c]) => <Bar key={k} dataKey={k} stackId="a" fill={c} />)}</BarChart>
            </ResponsiveContainer>
          </div>
          <div style={chartBox}>
            <div className="muted" style={{ fontSize: 12.5, marginBottom: 8, fontWeight: 700 }}>Orders &amp; revenue / day</div>
            <ResponsiveContainer width="100%" height={200}>
              <ComposedChart data={ordersRevenue}><CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,.07)" /><XAxis dataKey="day" tick={axis} /><YAxis yAxisId="l" allowDecimals={false} tick={axis} width={28} /><YAxis yAxisId="r" orientation="right" tick={axis} width={40} /><Tooltip contentStyle={{ background: "#14121f", border: "1px solid #3a2030", borderRadius: 10, fontSize: 12 }} /><Bar yAxisId="l" dataKey="orders" name="Orders" fill="#f5a524" /><Line yAxisId="r" type="monotone" dataKey="revenue" name="₹" stroke="#22c55e" strokeWidth={2} dot={false} /></ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* ---- Alerts table ---- */}
        <div className="glass card-pad" style={{ padding: 24 }} data-testid="admin-alerts-section">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
            <h2 style={{ fontSize: 22 }}><Bell size={18} style={{ verticalAlign: "-3px" }} /> Alerts</h2>
            <button className="btn btn-primary btn-sm" onClick={exportCSV} disabled={exporting} data-testid="export-csv-btn"><Download size={15} /> {exporting ? "Exporting…" : "Export CSV"}</button>
          </div>
          <div style={{ display: "flex", gap: 10, marginBottom: 16, flexWrap: "wrap", alignItems: "center" }}>
            <Filter size={16} className="muted" />
            <select className="input" style={{ maxWidth: 180 }} value={aType} onChange={(e) => { setAType(e.target.value); loadAlerts(e.target.value, aDays, aq); }} data-testid="alert-type-filter">
              <option value="">All types</option>
              {ALERT_KEYS.map(([k]) => <option key={k} value={k === "accident" ? "accident" : k}>{k.replace(/_/g, " ")}</option>)}
            </select>
            <select className="input" style={{ maxWidth: 140 }} value={aDays} onChange={(e) => { setADays(Number(e.target.value)); loadAlerts(aType, Number(e.target.value), aq); }} data-testid="alert-days-filter">
              <option value={1}>Last 24h</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={0}>All time</option>
            </select>
            <input className="input" style={{ maxWidth: 200 }} placeholder="Search plate" value={aq} onChange={(e) => { setAq(e.target.value); loadAlerts(aType, aDays, e.target.value); }} data-testid="alert-plate-filter" />
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead><tr style={{ textAlign: "left", color: "var(--muted)" }}>
                <th style={th}>Plate</th><th style={th}>Type</th><th style={th}>Note</th><th style={th}>When</th><th style={th}>Notified</th>
              </tr></thead>
              <tbody>
                {alerts.length === 0 && <tr><td style={td} colSpan={5}><span className="muted">No alerts for this filter.</span></td></tr>}
                {alerts.map((a) => (
                  <tr key={a.id} data-testid={`admin-alert-${a.id}`} style={{ borderTop: "1px solid rgba(179,18,47,.12)" }}>
                    <td style={td}>{a.number_plate}</td>
                    <td style={td}><span className="chip" style={{ padding: "2px 8px", fontSize: 11 }}>{a.type}</span></td>
                    <td style={td} className="muted">{a.scanner_note || "—"}</td>
                    <td style={td} className="muted">{a.created_at ? new Date(a.created_at).toLocaleString() : "—"}</td>
                    <td style={td}>{a.contact_channels_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* SOS list modal */}
      {sosList !== null && (
        <div onClick={() => setSosList(null)} style={{ position: "fixed", inset: 0, background: "rgba(3,3,8,.72)", backdropFilter: "blur(6px)", display: "grid", placeItems: "center", padding: 20, zIndex: 80 }} data-testid="sos-modal">
          <div className="glass" onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: 560, maxHeight: "80vh", overflowY: "auto", padding: 22, borderRadius: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h2 style={{ fontSize: 20 }}><Siren size={18} color="#ff3b5c" style={{ verticalAlign: "-3px" }} /> SOS events</h2>
              <button className="btn btn-ghost btn-sm" onClick={() => setSosList(null)} data-testid="sos-modal-close"><X size={16} /></button>
            </div>
            {sosList.length === 0 ? <p className="muted">No SOS events.</p> : sosList.map((x) => (
              <div key={x.id} data-testid={`sos-row-${x.id}`} style={{ borderTop: "1px solid var(--panel-brd)", padding: "11px 0", display: "flex", gap: 10, alignItems: "flex-start" }}>
                <Siren size={16} color={x.active ? "#ff3b5c" : "#9a9ab5"} style={{ marginTop: 2 }} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700 }}>{x.user_name} {x.active && <span className="chip" style={{ background: "rgba(255,59,92,.16)", color: "#ff8fa3", fontSize: 10.5, padding: "1px 7px" }}>ACTIVE</span>}</div>
                  <div className="muted" style={{ fontSize: 12 }}>{x.user_phone} · {x.created_at ? new Date(x.created_at).toLocaleString() : ""}{x.source ? ` · ${x.source}` : ""}</div>
                </div>
                {x.latitude != null && x.longitude != null && (
                  <a href={`https://www.openstreetmap.org/?mlat=${x.latitude}&mlon=${x.longitude}#map=16/${x.latitude}/${x.longitude}`} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm"><MapPin size={13} /> Map</a>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
