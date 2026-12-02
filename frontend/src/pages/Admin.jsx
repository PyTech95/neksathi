// Super-admin dashboard (the right-hand pane of the admin shell — the section
// menu lives in components/AdminLayout.jsx). One call to /admin/dashboard feeds
// every card and chart; it refreshes itself every 60 seconds.
import { useEffect, useState, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import api from "@/lib/api";
import { saveFile } from "@/lib/files";
import QuickTiles from "@/components/QuickTiles";
import AdminSetup from "@/components/AdminSetup";
import { QrCode as QrCodeIcon, Truck as TruckIcon, Store as StoreIcon, Tag as TagIcon, Gift as GiftIcon, Users as UsersIcon } from "lucide-react";
import CsvButton from "@/components/CsvButton";
import {
  ResponsiveContainer, ComposedChart, LineChart, BarChart, AreaChart, PieChart, Pie, Cell,
  Line, Bar, Area, XAxis, YAxis, CartesianGrid, Tooltip,
} from "recharts";
import {
  Users, Car, Bell, ShieldAlert, Siren, Video, Download, Filter, QrCode, Store, CreditCard,
  Phone, MessageSquare, Truck, Tags as TagsIcon, RefreshCw, Radio, UserPlus, Wallet, Clock,
  MapPin, X, TriangleAlert, PackageCheck, FileWarning, LifeBuoy, ChevronRight, CalendarDays,
} from "lucide-react";

const RED = "#e92546";
const num = (v) => (v == null ? "—" : Number(v).toLocaleString("en-IN"));
const money = (paise) => "₹" + Math.round((paise || 0) / 100).toLocaleString("en-IN");

// The last n day keys (YYYY-MM-DD), oldest first, for a gap-free x-axis.
function dayKeys(n) {
  const out = [];
  const now = Date.now();
  for (let i = n - 1; i >= 0; i--) out.push(new Date(now - i * 86400000).toISOString().slice(0, 10));
  return out;
}
const short = (day) => day.slice(8) + "/" + day.slice(5, 7);  // DD/MM

const ALERT_KEYS = [
  ["emergency", "#ff3b5c", "Emergency"], ["wrong_parking", "#f5a524", "Wrong parking"], ["theft", "#e92546", "Theft"],
  ["fire", "#f97316", "Fire"], ["towing", "#a855f7", "Towing"], ["speed_alert", "#38bdf8", "Overspeed"],
  ["accident", "#fb7185", "Accident"], ["sos_video", "#34d399", "SOS video"], ["found", "#22c55e", "Tag found"],
  ["card_message", "#c084fc", "Card message"],
];
const PIPELINE = [["paid", "Paid"], ["generating", "QR generating"], ["printed", "Printed"], ["shipped", "Shipped"], ["out_for_delivery", "Out for delivery"]];
const STOCK = [["available", "Available", "#38bdf8"], ["with_dealers", "With dealers", "#f5a524"], ["activated", "Activated", "#22c55e"], ["blocked", "Blocked", "#a1a1aa"]];

// chart styling that reads well in both Light and Dark theme
const GRID = "rgba(127,127,127,.22)";
const TICK = { fontSize: 11, fill: "#8a8aa0" };
const TIP = { background: "var(--bg)", border: "1px solid var(--panel-brd)", borderRadius: 10, fontSize: 12, color: "var(--text)" };
const TIP_LABEL = { color: "var(--text)", fontWeight: 700 };

function Stat({ icon, label, value, sub, color, onClick, testid }) {
  return (
    <div className={`glass card-pad${onClick ? " glass-hover" : ""}`} data-testid={testid}
      onClick={onClick} role={onClick ? "button" : undefined} style={{ padding: 16, cursor: onClick ? "pointer" : undefined }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
        <span style={{ width: 34, height: 34, borderRadius: 10, display: "grid", placeItems: "center", color, background: `${color}22` }}>{icon}</span>
        {onClick && <ChevronRight size={15} className="muted" />}
      </div>
      <div className="stat-num" style={{ fontSize: 25, lineHeight: 1.15 }}>{value ?? "—"}</div>
      <div style={{ fontSize: 12.5, fontWeight: 600, marginTop: 2 }}>{label}</div>
      {sub ? <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>{sub}</div> : null}
    </div>
  );
}

function Panel({ title, note, children, testid }) {
  return (
    <div className="glass card-pad" style={{ padding: 16 }} data-testid={testid}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, marginBottom: 10 }}>
        <b style={{ fontSize: 13.5 }}>{title}</b>
        {note ? <span className="muted" style={{ fontSize: 11 }}>{note}</span> : null}
      </div>
      {children}
    </div>
  );
}

const SectionTitle = ({ children }) => (
  <h2 style={{ fontSize: 12, margin: "4px 0 10px", color: "var(--muted)", textTransform: "uppercase", letterSpacing: ".08em", fontWeight: 800 }}>{children}</h2>
);

const th = { padding: "8px 10px", fontWeight: 600, fontSize: 12, textTransform: "uppercase", letterSpacing: ".04em" };
const td = { padding: "12px 10px" };

export default function Admin() {
  const nav = useNavigate();
  const [data, setData] = useState(null);
  const [range, setRange] = useState(30);
  const [updated, setUpdated] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [sosList, setSosList] = useState(null);     // null = closed
  // alerts table
  const [alerts, setAlerts] = useState([]);
  const [aType, setAType] = useState("");
  const [aDays, setADays] = useState(30);
  const [aq, setAq] = useState("");
  const [exporting, setExporting] = useState(false);
  const timer = useRef(null);

  const loadDashboard = useCallback(async () => {
    setRefreshing(true);
    try {
      const r = (await api.get("/admin/dashboard")).data;
      setData(r); setUpdated(new Date());
    } catch { /* keep the previous numbers on a failed refresh */ }
    finally { setRefreshing(false); }
  }, []);

  const loadAlerts = async (type = aType, days = aDays, query = aq) => {
    const p = new URLSearchParams();
    if (type) p.set("type", type);
    p.set("days", days);
    if (query) p.set("q", query);
    try { setAlerts((await api.get(`/admin/alerts?${p.toString()}`)).data.results || []); }
    catch { setAlerts([]); }
  };

  useEffect(() => {
    loadDashboard();
    loadAlerts();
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
      await saveFile(new Blob([res.data], { type: "text/csv" }), `neksathi-alerts-${aDays}d.csv`, { mime: "text/csv" });
    } finally { setExporting(false); }
  };

  const u = data?.user_numbers, b = data?.business, s = data?.safety;
  const m = data?.money, rt = b?.revenue?.today, rm = b?.revenue?.month;
  // "online orders ₹x · renewals ₹y ..." under a revenue card
  const revParts = (r) => (r ? [["orders", "orders"], ["renewals", "renewals"], ["wallet_recharges", "wallet recharges"], ["online_activations", "distributor online"], ["services", "safety services"]]
    .filter(([k]) => r[k] > 0).map(([k, l]) => `${l} ${money(r[k])}`).concat(r.refunds > 0 ? [`refunds −${money(r.refunds)}`] : []).join(" · ") : "");
  const activeSos = data?.active_sos || [];

  // ---- chart data (sliced to the chosen range) ----
  const keys = dayKeys(range);
  const seriesBy = (rows, valKey = "n") => {
    const m = {}; (rows || []).forEach((r) => { m[r._id?.day] = r[valKey] || 0; });
    return keys.map((day) => ({ day: short(day), v: m[day] || 0 }));
  };
  const newUsers = seriesBy(data?.charts?.new_users);
  const activeUsers = seriesBy(data?.charts?.active_users);
  const alertsByDay = (() => {
    const m = {};
    keys.forEach((day) => { m[day] = { day: short(day) }; ALERT_KEYS.forEach(([k]) => { m[day][k] = 0; }); });
    (data?.charts?.alerts || []).forEach((r) => {
      const d = r._id?.day; let k = r._id?.k;
      if (typeof k === "string" && k.startsWith("accident")) k = "accident";
      if (m[d] && k != null && k in m[d]) m[d][k] += (r.n || 0);
    });
    return keys.map((day) => m[day]);
  })();
  const ordersRevenue = (() => {
    const o = {}; (data?.charts?.orders || []).forEach((r) => { o[r._id?.day] = r.n || 0; });
    const rev = {}; (data?.charts?.revenue || []).forEach((r) => { rev[r._id?.day] = Math.round((r.paise || 0) / 100); });
    return keys.map((day) => ({ day: short(day), orders: o[day] || 0, revenue: rev[day] || 0 }));
  })();
  const stockData = STOCK.map(([k, label, color]) => ({ name: label, value: b?.qr_stock?.[k] || 0, color }));
  const stockTotal = stockData.reduce((a, x) => a + x.value, 0);
  const alertRows = ALERT_KEYS.map(([k, color, label]) => ({ k, color, label, n: s?.alerts_24h_by_type?.[k] || 0 })).sort((a, z) => z.n - a.n);
  const alertMax = Math.max(1, ...alertRows.map((r) => r.n));
  const ordersOpen = b ? PIPELINE.reduce((a, [k]) => a + (b.orders?.[k] || 0), 0) : null;

  return (
    <div className="page" data-testid="admin-page">
      <div className="container-nk">
        {/* header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 12, marginBottom: 18 }}>
          <div>
            <span className="chip">Super admin</span>
            <h1 style={{ fontSize: 28, marginTop: 10 }}>Console <span className="neon">dashboard</span></h1>
            <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>Users, sales and safety at a glance. Refreshes every minute.</p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span className="muted" style={{ fontSize: 12 }} data-testid="updated-at">
              {updated ? `Updated ${updated.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "Loading…"}
            </span>
            <button className="btn btn-ghost btn-sm" onClick={loadDashboard} disabled={refreshing} data-testid="refresh-btn">
              <RefreshCw size={15} className={refreshing ? "spin" : ""} /> Refresh
            </button>
          </div>
        </div>

        <QuickTiles title="What do you want to do?" testid="admin-quick" tiles={[
          { to: "/admin/qr", Icon: QrCodeIcon, title: "Make QR stickers", sub: "For company stock or a distributor", primary: true, tid: "quick-qr" },
          { to: "/admin/orders", Icon: TruckIcon, title: "QR orders", sub: "Print, dispatch and track", tid: "quick-orders" },
          { to: "/admin/dealers", Icon: StoreIcon, title: "Distributors", sub: "Add one, see stock and sales", tid: "quick-dealers" },
          { to: "/admin/plans", Icon: TagIcon, title: "Plans and prices", sub: "Vehicle, tag and safety plans", tid: "quick-plans" },
          { to: "/admin/packs", Icon: GiftIcon, title: "Create a pack", sub: "Several plans at one price", tid: "quick-packs" },
          { to: "/admin/users", Icon: UsersIcon, title: "Customers", sub: "Find a user, see what they have", tid: "quick-users" },
        ]} />

        <AdminSetup />

        {/* active SOS — stays in red at the top until acknowledged */}
        {activeSos.length > 0 && (
          <div className="glass card-pad" data-testid="active-sos-banner" onClick={openSos} role="button"
            style={{ cursor: "pointer", marginBottom: 18, padding: 14, border: "1.5px solid #ff3b5c", background: "rgba(255,59,92,.12)", display: "flex", alignItems: "center", gap: 12 }}>
            <Siren size={24} color="#ff3b5c" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <b style={{ color: "#ff3b5c" }}>{activeSos.length} active SOS right now</b>
              <div className="muted" style={{ fontSize: 12.5 }}>{activeSos.slice(0, 3).map((x) => x.user_name).join(", ")}{activeSos.length > 3 ? "…" : ""} · tap to view</div>
            </div>
            <ChevronRight size={18} color="#ff3b5c" />
          </div>
        )}

        {/* ---- users ---- */}
        <SectionTitle>Users</SectionTitle>
        <div className="grid grid-4 admin-cards" style={{ marginBottom: 22, gap: 14 }}>
          <Stat icon={<Users size={18} />} label="Total users" value={num(u?.total)} color={RED} testid="card-total" onClick={() => nav("/admin/users")} />
          <Stat icon={<Radio size={18} />} label="Live users" value={num(u?.live)} sub="online in the last 5 min" color="#22c55e" testid="card-live" onClick={() => nav("/admin/users?status=live")} />
          <Stat icon={<Clock size={18} />} label="Active users (30 days)" value={num(u?.active?.m30)} sub={`7 days ${num(u?.active?.d7)} · today ${num(u?.active?.today)}`} color="#38bdf8" testid="card-active" onClick={() => nav("/admin/users?status=active30")} />
          <Stat icon={<Siren size={18} />} label="SOS users" value={num(u?.sos?.all)} sub={`now ${num(u?.sos?.active)} · today ${num(u?.sos?.today)} · 30 days ${num(u?.sos?.m30)}`} color="#ff3b5c" testid="card-sos" onClick={openSos} />
          <Stat icon={<UserPlus size={18} />} label="New users (7 days)" value={num(u?.new?.d7)} sub={`today ${num(u?.new?.today)}`} color="#f5a524" testid="card-new" onClick={() => nav("/admin/users?status=new")} />
          <Stat icon={<CreditCard size={18} />} label="Paid users" value={num(u?.paid)} sub="at least one active plan" color="#16a34a" testid="card-paid" onClick={() => nav("/admin/users?status=paid")} />
          <Stat icon={<TriangleAlert size={18} />} label="Expiring soon" value={num(u?.expiring)} sub="plan ends within 30 days" color="#fb923c" testid="card-expiring" onClick={() => nav("/admin/users?status=expiring")} />
          <Stat icon={<ShieldAlert size={18} />} label="Suspended" value={num(u?.suspended)} color="#8a8aa0" testid="card-suspended" onClick={() => nav("/admin/users?status=suspended")} />
        </div>

        {/* ---- business ---- */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <SectionTitle>Business</SectionTitle>
          <CsvButton url="/admin/revenue/export.csv" filename="neksathi-money-received.csv" label="Money received, day by day (CSV)" testid="dash-revenue-csv" />
        </div>
        <div className="grid grid-4 admin-cards" style={{ marginBottom: 14, gap: 14 }}>
          <Stat icon={<Wallet size={18} />} label="Received online today" value={b ? money(b.revenue?.today_paise) : "—"} sub={revParts(rt)} color="#16a34a" testid="card-revenue-today" />
          <Stat icon={<CalendarDays size={18} />} label="Received online this month" value={b ? money(b.revenue?.month_paise) : "—"} sub={revParts(rm)} color="#22c55e" testid="card-revenue-month" />
          <Stat icon={<CreditCard size={18} />} label="Active plans" value={num(b?.active_plans)} color="#38bdf8" testid="card-plans" />
          <Stat icon={<Store size={18} />} label="Active dealers" value={num(b?.active_dealers)} color="#a855f7" testid="card-dealers" onClick={() => nav("/admin/dealers")} />
          <Stat icon={<Car size={18} />} label="Vehicles" value={num(b?.vehicles)} color="#ff4d67" testid="card-vehicles" />
          <Stat icon={<TagsIcon size={18} />} label="Tags" value={num(b?.tags)} color="#f59e0b" testid="card-tags" />
          <Stat icon={<PackageCheck size={18} />} label="QR in stock" value={num(b?.qr_stock?.available)} sub={b ? `with dealers ${num(b.qr_stock?.with_dealers)}` : ""} color="#38bdf8" testid="card-qr-stock" onClick={() => nav("/admin/qr")} />
          <Stat icon={<QrCode size={18} />} label="QR activated" value={num(b?.qr_stock?.activated)} sub={b ? `blocked ${num(b.qr_stock?.blocked)}` : ""} color="#22c55e" testid="card-qr-activated" onClick={() => nav("/admin/qr")} />
        </div>

        {/* ---- money: wallets, payouts, commission ---- */}
        {m && (
          <>
            <SectionTitle>Wallets and payouts</SectionTitle>
            <div className="grid grid-4 admin-cards" style={{ marginBottom: 14, gap: 14 }}>
              <Stat icon={<Wallet size={18} />} label="In distributor wallets" value={money(m.dealer_wallets_paise)} sub="advance not used yet" color="#38bdf8" testid="card-dealer-wallets" onClick={() => nav("/admin/wallets")} />
              <Stat icon={<CreditCard size={18} />} label="Withdraw requests waiting" value={num(m.pending_withdrawals)} sub={m.pending_withdrawals ? `${money(m.pending_withdrawals_paise)} to pay` : "nothing to pay"} color={m.pending_withdrawals ? "#e92546" : "#8a8aa0"} testid="card-withdrawals" onClick={() => nav("/admin/withdrawals")} />
              <Stat icon={<Store size={18} />} label="Commission this month" value={money(m.commission_month_paise)} sub={`advance received ${money(m.advance_month_paise)}`} color="#a855f7" testid="card-commission" onClick={() => nav("/admin/wallets")} />
              <Stat icon={<UserPlus size={18} />} label="Referral rewards this month" value={money(m.referral_month_paise)} sub={`in customer wallets ${money(m.customer_wallets_paise)}`} color="#22c55e" testid="card-referral" onClick={() => nav("/admin/referrals")} />
            </div>
            {m.top_distributors?.length > 0 && (
              <div style={{ marginBottom: 22 }}>
                <Panel title="Top distributors this month" note="by sales value" testid="top-distributors">
                  {m.top_distributors.map((t, i) => (
                    <div key={t.vendor_id} role="button" onClick={() => nav(`/admin/wallets/${t.vendor_id}`)} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "9px 2px", borderTop: i ? "1px solid var(--panel-brd)" : 0, cursor: "pointer" }} data-testid={`top-dist-${i}`}>
                      <span><b>{i + 1}. {t.name}</b>{t.city ? <span className="muted" style={{ fontSize: 12.5 }}> · {t.city}</span> : null}</span>
                      <span><b>{money(t.sales_paise)}</b><span className="muted" style={{ fontSize: 12.5 }}> · {t.sales} sale{t.sales === 1 ? "" : "s"}</span></span>
                    </div>
                  ))}
                </Panel>
              </div>
            )}
          </>
        )}

        {/* orders waiting at each stage */}
        <div style={{ marginBottom: 22 }}>
          <Panel title="Orders waiting at each stage" note={ordersOpen != null ? `${num(ordersOpen)} in progress` : ""} testid="orders-pipeline">
            <div className="admin-pipe">
              {PIPELINE.map(([k, label], i) => (
                <div key={k} className="admin-pipe-step" role="button" onClick={() => nav("/admin/orders")} data-testid={`pipe-${k}`}>
                  <div className="muted" style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: ".06em" }}>STEP {i + 1}</div>
                  <div className="stat-num" style={{ fontSize: 22, lineHeight: 1.2 }}>{num(b?.orders?.[k])}</div>
                  <div style={{ fontSize: 12, fontWeight: 600, display: "flex", alignItems: "center", gap: 5 }}><Truck size={12} className="muted" /> {label}</div>
                </div>
              ))}
            </div>
          </Panel>
        </div>

        {/* ---- safety & system ---- */}
        <SectionTitle>Safety &amp; system</SectionTitle>
        <div className="grid grid-4 admin-cards" style={{ marginBottom: 26, gap: 14 }}>
          <Stat icon={<Bell size={18} />} label="Alerts (24 hours)" value={num(s?.alerts_24h_total)} color="#f5a524" testid="card-alerts" />
          <Stat icon={<FileWarning size={18} />} label="Open incidents" value={num(s?.open_incidents)} color="#fb7185" testid="card-incidents" onClick={() => nav("/admin/incidents")} />
          <Stat icon={<ShieldAlert size={18} />} label="Intruder captures today" value={num(s?.intruder_today)} color="#ff3b5c" testid="card-intruder" onClick={() => nav("/admin/intruder")} />
          <Stat icon={<LifeBuoy size={18} />} label="Open support tickets" value={num(s?.open_tickets)} color="#38bdf8" testid="card-tickets" onClick={() => nav("/admin/support")} />
          <Stat icon={<MessageSquare size={18} />} label="Messages failed today" value={num(s?.msgs_failed_today)} sub="WhatsApp + SMS" color="#f97316" testid="card-failed" onClick={() => nav("/admin/comms")} />
          <Stat icon={<Phone size={18} />} label="Calls connected today" value={num(s?.calls_today)} color="#22c55e" testid="card-calls" onClick={() => nav("/admin/calls")} />
          <Stat icon={<Video size={18} />} label="SOS videos (24 hours)" value={num(s?.alerts_24h_by_type?.sos_video)} color={RED} testid="card-sos-videos" />
          <Stat icon={<MapPin size={18} />} label="Tag found scans (24 hours)" value={num(s?.alerts_24h_by_type?.found)} color="#16a34a" testid="card-found" />
        </div>

        {/* ---- trends ---- */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
          <SectionTitle>Trends</SectionTitle>
          <div className="admin-seg" data-testid="range-switch">
            {[[1, "Today"], [7, "7 days"], [30, "30 days"]].map(([v, l]) => (
              <button key={v} type="button" className={range === v ? "on" : ""} onClick={() => setRange(v)} data-testid={`range-${v}`}>{l}</button>
            ))}
          </div>
        </div>
        <div className="grid grid-2" style={{ marginBottom: 16, gap: 16 }}>
          <Panel title="New users per day" testid="chart-new-users">
            <ResponsiveContainer width="100%" height={210}>
              <AreaChart data={newUsers} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={GRID} /><XAxis dataKey="day" tick={TICK} minTickGap={14} /><YAxis allowDecimals={false} tick={TICK} width={32} />
                <Tooltip contentStyle={TIP} labelStyle={TIP_LABEL} />
                <Area type="monotone" dataKey="v" name="New users" stroke={RED} strokeWidth={2} fill="rgba(233,37,70,.22)" />
              </AreaChart>
            </ResponsiveContainer>
          </Panel>
          <Panel title="Active users per day" testid="chart-active-users">
            <ResponsiveContainer width="100%" height={210}>
              <LineChart data={activeUsers} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={GRID} /><XAxis dataKey="day" tick={TICK} minTickGap={14} /><YAxis allowDecimals={false} tick={TICK} width={32} />
                <Tooltip contentStyle={TIP} labelStyle={TIP_LABEL} />
                <Line type="monotone" dataKey="v" name="Active users" stroke="#38bdf8" strokeWidth={2} dot={range <= 7} />
              </LineChart>
            </ResponsiveContainer>
          </Panel>
          <Panel title="Alerts per day, by type" testid="chart-alerts">
            <ResponsiveContainer width="100%" height={210}>
              <BarChart data={alertsByDay} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={GRID} /><XAxis dataKey="day" tick={TICK} minTickGap={14} /><YAxis allowDecimals={false} tick={TICK} width={32} />
                <Tooltip contentStyle={TIP} labelStyle={TIP_LABEL} cursor={{ fill: "rgba(127,127,127,.12)" }} />
                {ALERT_KEYS.map(([k, c, label]) => <Bar key={k} dataKey={k} name={label} stackId="a" fill={c} />)}
              </BarChart>
            </ResponsiveContainer>
          </Panel>
          <Panel title="Orders and revenue per day" note="bars: orders · line: ₹" testid="chart-orders">
            <ResponsiveContainer width="100%" height={210}>
              <ComposedChart data={ordersRevenue} margin={{ top: 6, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={GRID} /><XAxis dataKey="day" tick={TICK} minTickGap={14} />
                <YAxis yAxisId="l" allowDecimals={false} tick={TICK} width={32} /><YAxis yAxisId="r" orientation="right" tick={TICK} width={46} />
                <Tooltip contentStyle={TIP} labelStyle={TIP_LABEL} cursor={{ fill: "rgba(127,127,127,.12)" }} />
                <Bar yAxisId="l" dataKey="orders" name="Orders" fill="#f5a524" radius={[4, 4, 0, 0]} />
                <Line yAxisId="r" type="monotone" dataKey="revenue" name="Revenue ₹" stroke="#16a34a" strokeWidth={2} dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </Panel>
        </div>
        <div className="grid grid-2" style={{ marginBottom: 26, gap: 16 }}>
          <Panel title="QR stock" note="right now" testid="chart-qr-stock">
            <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
              <div style={{ width: 170, height: 170, position: "relative", flexShrink: 0 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={stockTotal ? stockData : [{ name: "No stock", value: 1, color: "rgba(127,127,127,.25)" }]} dataKey="value" nameKey="name" innerRadius={52} outerRadius={80} paddingAngle={stockTotal ? 2 : 0} stroke="none">
                      {(stockTotal ? stockData : [{ color: "rgba(127,127,127,.25)" }]).map((x, i) => <Cell key={i} fill={x.color} />)}
                    </Pie>
                    {stockTotal ? <Tooltip contentStyle={TIP} labelStyle={TIP_LABEL} /> : null}
                  </PieChart>
                </ResponsiveContainer>
                <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", pointerEvents: "none", textAlign: "center" }}>
                  <div><div className="stat-num" style={{ fontSize: 20 }}>{num(stockTotal)}</div><div className="muted" style={{ fontSize: 10.5 }}>QR stickers</div></div>
                </div>
              </div>
              <div style={{ flex: 1, minWidth: 150, display: "grid", gap: 9 }}>
                {stockData.map((x) => (
                  <div key={x.name} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                    <span style={{ width: 10, height: 10, borderRadius: 3, background: x.color, flexShrink: 0 }} />
                    <span style={{ flex: 1 }}>{x.name}</span><b>{num(x.value)}</b>
                  </div>
                ))}
              </div>
            </div>
          </Panel>
          <Panel title="Alerts by type" note="last 24 hours" testid="alerts-by-type">
            <div style={{ display: "grid", gap: 8 }}>
              {alertRows.map((r) => (
                <div key={r.k} style={{ display: "grid", gridTemplateColumns: "108px 1fr 34px", alignItems: "center", gap: 10, fontSize: 12.5 }}>
                  <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.label}</span>
                  <div className="admin-bar-track"><div style={{ width: `${(r.n / alertMax) * 100}%`, height: "100%", background: r.color, borderRadius: 999 }} /></div>
                  <b style={{ textAlign: "right" }}>{num(r.n)}</b>
                </div>
              ))}
            </div>
          </Panel>
        </div>

        {/* ---- alerts table ---- */}
        <div className="glass card-pad" style={{ padding: 20 }} data-testid="admin-alerts-section">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
            <h2 style={{ fontSize: 20 }}><Bell size={17} style={{ verticalAlign: "-3px" }} /> Alerts</h2>
            <button className="btn btn-primary btn-sm" onClick={exportCSV} disabled={exporting} data-testid="export-csv-btn"><Download size={15} /> {exporting ? "Exporting…" : "Export CSV"}</button>
          </div>
          <div style={{ display: "flex", gap: 10, marginBottom: 14, flexWrap: "wrap", alignItems: "center" }}>
            <Filter size={16} className="muted" />
            <select className="input" style={{ maxWidth: 180 }} value={aType} onChange={(e) => { setAType(e.target.value); loadAlerts(e.target.value, aDays, aq); }} data-testid="alert-type-filter">
              <option value="">All types</option>
              {ALERT_KEYS.map(([k, , label]) => <option key={k} value={k}>{label}</option>)}
            </select>
            <select className="input" style={{ maxWidth: 150 }} value={aDays} onChange={(e) => { setADays(Number(e.target.value)); loadAlerts(aType, Number(e.target.value), aq); }} data-testid="alert-days-filter">
              <option value={1}>Last 24 hours</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={0}>All time</option>
            </select>
            <input className="input" style={{ maxWidth: 200 }} placeholder="Search vehicle number" value={aq} onChange={(e) => { setAq(e.target.value); loadAlerts(aType, aDays, e.target.value); }} data-testid="alert-plate-filter" />
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead><tr style={{ textAlign: "left", color: "var(--muted)" }}>
                <th style={th}>Vehicle / item</th><th style={th}>Type</th><th style={th}>Note</th><th style={th}>When</th><th style={th}>Notified</th>
              </tr></thead>
              <tbody>
                {alerts.length === 0 && <tr><td style={td} colSpan={5}><span className="muted">No alerts for this filter.</span></td></tr>}
                {alerts.map((a) => (
                  <tr key={a.id} data-testid={`admin-alert-${a.id}`} style={{ borderTop: "1px solid var(--panel-brd)" }}>
                    <td style={td}>{a.number_plate}</td>
                    <td style={td}><span className="chip" style={{ padding: "2px 8px", fontSize: 11 }}>{String(a.type || "").replace(/_/g, " ")}</span></td>
                    <td style={td} className="muted">{a.scanner_note || "—"}</td>
                    <td style={{ ...td, whiteSpace: "nowrap" }} className="muted">{a.created_at ? new Date(a.created_at).toLocaleString() : "—"}</td>
                    <td style={td}>{a.contact_channels_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* SOS list */}
      {sosList !== null && (
        <div onClick={() => setSosList(null)} data-testid="sos-modal"
          style={{ position: "fixed", inset: 0, background: "rgba(3,3,8,.72)", backdropFilter: "blur(6px)", display: "grid", placeItems: "center", padding: 20, zIndex: 3300 }}>
          <div className="glass" onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: 560, maxHeight: "80vh", overflowY: "auto", padding: 22, borderRadius: 18, background: "var(--bg)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h2 style={{ fontSize: 20 }}><Siren size={18} color="#ff3b5c" style={{ verticalAlign: "-3px" }} /> SOS in the last 30 days</h2>
              <button className="btn btn-ghost btn-sm" onClick={() => setSosList(null)} data-testid="sos-modal-close" aria-label="Close"><X size={16} /></button>
            </div>
            {sosList.length === 0 ? <p className="muted">No SOS raised in this period.</p> : sosList.map((x) => (
              <div key={x.id} data-testid={`sos-row-${x.id}`} style={{ borderTop: "1px solid var(--panel-brd)", padding: "11px 0", display: "flex", gap: 10, alignItems: "flex-start" }}>
                <Siren size={16} color={x.active ? "#ff3b5c" : "#8a8aa0"} style={{ marginTop: 3, flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700 }}>
                    {x.user_name}{" "}
                    <span className="pill" style={{ fontSize: 10.5, padding: "1px 8px", background: x.active ? "rgba(255,59,92,.16)" : "rgba(127,127,127,.16)", color: x.active ? "#ff3b5c" : "var(--muted)" }}>
                      {x.active ? "Active" : x.acknowledged ? "Acknowledged" : "Ended"}
                    </span>
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>{x.user_phone}{x.user_phone ? " · " : ""}{x.created_at ? new Date(x.created_at).toLocaleString() : ""}</div>
                </div>
                {x.latitude != null && x.longitude != null && (
                  <a href={`https://www.google.com/maps?q=${x.latitude},${x.longitude}`} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm" data-testid={`sos-map-${x.id}`}><MapPin size={13} /> Map</a>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
