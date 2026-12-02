// "Buy a QR": every product on one page. Tick what you want to protect, the
// total adds up in the bar at the bottom, then Continue → details → pay once.
// Plans, prices and features all come from admin → Plans / Tag plans.
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ChevronDown, ArrowRight, Loader2, Gift, Check } from "lucide-react";
import api from "@/lib/api";
import { useT } from "@/lib/i18n";
import { rupee } from "@/lib/pay";
import { PRODUCTS, GROUPS, plansOf, defaultPlan, planFeatures, validityDays, productOf, serviceProducts, productName, productLine, serviceFeatures, isService } from "@/lib/catalog";
import { useCart, newUid } from "@/lib/cart";
import { usePacks, packLines, packSavings, packItemText } from "@/lib/packs";
import BottomSheet from "@/components/BottomSheet";
import StickyBar from "@/components/StickyBar";
import { ProductIcon, TopBar, BuyActivateTabs, Tick, FeatureList } from "@/components/ShopBits";

export function useShopPlans() {
  const [data, setData] = useState({ loading: true, vehicle: [], tag: [], service: [], paused: false });
  useEffect(() => {
    let live = true;
    Promise.all([
      api.get("/plans").then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []),
      api.get("/tag-plans").then((r) => r.data?.items || []).catch(() => []),
      api.get("/public/app-config").then((r) => !!r.data?.purchases_paused).catch(() => false),
      api.get("/service-plans").then((r) => r.data?.items || []).catch(() => []),
    ]).then(([vehicle, tag, paused, service]) => { if (live) setData({ loading: false, vehicle, tag, service, paused }); });
    return () => { live = false; };
  }, []);
  return data;
}

export const daysText = (t, days) => (days % 365 === 0 ? t(days === 365 ? "shop.oneYear" : "shop.years", { n: days / 365 }) : t("shop.days", { n: days }));

export default function Shop() {
  const { t } = useT();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const plans = useShopPlans();
  const packs = usePacks();
  const [lines, saveCart] = useCart();
  const [group, setGroup] = useState("all");
  const [open, setOpen] = useState({});
  const [sheet, setSheet] = useState(null);       // product key whose plan is being changed
  const [pick, setPick] = useState("");

  const products = useMemo(() => [
    ...serviceProducts(plans.service),
    ...PRODUCTS.map((p) => ({ ...p, plans: plansOf(p, plans.vehicle, plans.tag) })).filter((p) => p.plans.length),
  ], [plans]);

  // /shop?add=car ticks that product (links from the home screen).
  useEffect(() => {
    const add = params.get("add");
    if (!add || plans.loading) return;
    const p = products.find((x) => x.key === add);
    if (p && !lines.some((l) => l.key === add)) saveCart((ls) => [...ls, { uid: newUid(), key: add, plan_id: defaultPlan(p.plans).id }]);
    if (p) setOpen((o) => ({ ...o, [add]: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, plans.loading]);

  // /shop?pack=<id> adds that pack (links from the website).
  useEffect(() => {
    const id = params.get("pack");
    const pack = id && (packs || []).find((x) => x.id === id);
    if (pack && !lines.some((l) => l.pack === id)) addPack(pack);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, packs]);

  // /shop?vehicle=<id> or ?tag=<id> (from a vehicle or tag page): that item, already named.
  useEffect(() => {
    const vid = params.get("vehicle"); const tid = params.get("tag");
    if (!(vid || tid) || plans.loading) return;
    api.get(vid ? `/vehicles/${vid}` : `/tags/${tid}`).then((r) => {
      const d = r.data || {};
      const p = products.find((x) => x.key === (productOf(vid ? "vehicle" : "tag", vid ? d.vehicle_type : d.tag_type) || {}).key);
      if (!p || !d.id) return;
      saveCart((ls) => (ls.some((l) => l.ref_id === d.id) ? ls
        : [...ls, { uid: newUid(), key: p.key, plan_id: defaultPlan(p.plans).id, ref_id: d.id, value: vid ? d.number_plate : d.name }]));
      setOpen((o) => ({ ...o, [p.key]: true }));
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, plans.loading]);

  const packList = packs || [];
  const groups = GROUPS.filter((g) => g === "all" || (g === "packs" ? packList.length > 0 : products.some((p) => p.group === g)));
  const shown = products.filter((p) => group === "all" || p.group === group);
  const planById = (p, id) => p.plans.find((x) => x.id === id);
  // A product's own ticks: lines that came with a pack are counted with the pack, not here.
  const inCart = (key) => lines.filter((l) => l.key === key && !l.pack);
  const inPack = (key) => lines.some((l) => l.key === key && l.pack);
  // Lines whose plan was taken off sale are left out (and dropped at checkout).
  const valid = lines.filter((l) => { const p = products.find((x) => x.key === l.key); return p && planById(p, l.plan_id); });
  const priceOf = (l) => planById(products.find((x) => x.key === l.key), l.plan_id).price_cents || 0;
  const packed = packSavings(valid.map((l) => ({ ...l, price: priceOf(l) })), packList);
  const saved = Object.values(packed.save).reduce((s, v) => s + v, 0);
  const total = valid.reduce((s, l) => s + priceOf(l), 0) - saved;

  const toggle = (p) => {
    if (isService(p) && inPack(p.key)) return;          // already in the basket with a pack
    if (inCart(p.key).length) saveCart((ls) => ls.filter((l) => l.key !== p.key || l.pack));
    else saveCart((ls) => [...ls, { uid: newUid(), key: p.key, plan_id: defaultPlan(p.plans).id }]);
  };
  // A pack goes in whole (one of each pack). A service it brings is not kept twice.
  const addPack = (pack) => saveCart((ls) => {
    const fresh = packLines(pack);
    const svcKeys = new Set(fresh.filter((l) => l.key.startsWith("svc_")).map((l) => l.key));
    return [...ls.filter((l) => l.pack !== pack.id && !(svcKeys.has(l.key))), ...fresh];
  });
  const removePack = (pack) => saveCart((ls) => ls.filter((l) => l.pack !== pack.id));
  const openSheet = (p) => { setSheet(p.key); setPick(inCart(p.key)[0]?.plan_id || defaultPlan(p.plans).id); };
  const sp = products.find((p) => p.key === sheet);
  const confirmSheet = () => {
    saveCart((ls) => (ls.some((l) => l.key === sp.key && !l.pack)
      ? ls.map((l) => (l.key === sp.key && !l.pack ? { ...l, plan_id: pick } : l))
      : [...ls, { uid: newUid(), key: sp.key, plan_id: pick }]));
    setSheet(null);
  };
  const names = [
    ...Object.values(packed.complete).map((c) => c.pack.name),
    ...[...new Set(valid.filter((l) => !packed.complete[l.pack]).map((l) => l.key))].map((k) => productName(t, products.find((x) => x.key === k))),
  ];
  const firstSticker = shown.find((p) => !isService(p));

  return (
    <div className="ns-page" data-testid="shop-page">
      <TopBar title={t("shop.getProtected")} right={<Link to="/get-help" className="ns-link" style={{ padding: "0 8px" }} data-testid="shop-help">{t("shop.help")}</Link>} />
      <BuyActivateTabs active="buy" />
      <p className="ns-sub" style={{ margin: 0, fontSize: 14 }}>{t("shop.intro")}</p>

      {plans.paused && <div className="ns-card ns-warn" style={{ fontWeight: 700, fontSize: 13.5 }} data-testid="shop-paused">{t("shop.paused")}</div>}

      {groups.length > 2 && (
        <div className="ns-chips" role="group" aria-label={t("shop.show")}>
          {groups.map((g) => (
            <button key={g} type="button" className="ns-chip" aria-pressed={group === g} onClick={() => setGroup(g)} data-testid={`shop-group-${g}`}>{t(`shop.g.${g}`)}</button>
          ))}
        </div>
      )}

      {plans.loading && <div className="ns-card ns-row" style={{ justifyContent: "center", gap: 8 }}><Loader2 size={18} className="spin" /> {t("common.loading")}</div>}
      {!plans.loading && !products.length && <div className="ns-card ns-sub" data-testid="shop-empty">{t("shop.noPlans")}</div>}

      {(group === "all" || group === "packs") && packList.length > 0 && (
        <>
          <h2 className="ns-h3" style={{ margin: "6px 4px 0" }}>{t("shop.h.packs")}<span className="ns-sub" style={{ display: "block", fontSize: 12.5, fontWeight: 600 }}>{t("shop.h.packs.sub")}</span></h2>
          {packList.map((pack) => {
            const on = lines.some((l) => l.pack === pack.id);
            return (
              <article key={pack.id} className={`ns-item${on ? " on" : ""}`} data-testid={`shop-pack-${pack.id}`}>
                <div className="ns-item-row" style={{ cursor: "default" }}>
                  <span className="ns-tile tone-amber" aria-hidden="true"><Gift size={22} strokeWidth={2.1} /></span>
                  <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
                    <span style={{ fontWeight: 800, fontSize: 15.5 }}>{pack.name}{pack.popular ? <span className="ns-pill ns-info" style={{ marginLeft: 6 }}>{t("shop.popular")}</span> : null}</span>
                    {pack.description && <span className="ns-sub" style={{ fontSize: 12.5 }}>{pack.description}</span>}
                    {pack.save_cents > 0 && <span className="ns-pill ns-ok" style={{ alignSelf: "flex-start" }} data-testid={`shop-pack-save-${pack.id}`}>{t("shop.packSave", { amount: rupee(pack.save_cents) })}</span>}
                  </span>
                  <span style={{ textAlign: "right", flex: "0 0 auto" }}>
                    <span className="ns-price" style={{ display: "block", fontSize: 18 }}>{rupee(pack.price_cents)}</span>
                    {pack.save_cents > 0 && <span className="ns-sub" style={{ fontSize: 12, textDecoration: "line-through" }}>{rupee(pack.total_cents)}</span>}
                  </span>
                </div>
                <ul className="ns-feats" data-testid={`shop-pack-items-${pack.id}`}>
                  {pack.items.map((it, i) => <li key={`${it.plan_id}-${i}`}><Check size={14} strokeWidth={3} /><span>{packItemText(it)}</span></li>)}
                </ul>
                {on ? (
                  <div className="ns-row" style={{ gap: 8 }}>
                    <span className="ns-pill ns-ok" style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 44, whiteSpace: "nowrap" }}><Check size={15} style={{ flex: "0 0 auto" }} /> {t("shop.packAdded")}</span>
                    <button type="button" className="ns-btn ns-btn-ghost" style={{ minHeight: 44 }} onClick={() => removePack(pack)} data-testid={`shop-pack-remove-${pack.id}`}>{t("shop.packRemove")}</button>
                  </div>
                ) : (
                  <button type="button" className="ns-btn ns-btn-block" style={{ minHeight: 46 }} disabled={plans.paused} onClick={() => addPack(pack)} data-testid={`shop-pack-add-${pack.id}`}>{t("shop.packAdd", { price: rupee(pack.price_cents) })}</button>
                )}
              </article>
            );
          })}
        </>
      )}

      {shown.map((p, i) => {
        const mine = inCart(p.key);
        const on = mine.length > 0 || (isService(p) && inPack(p.key));
        const plan = on ? planById(p, (mine[0] || lines.find((l) => l.key === p.key)).plan_id) || defaultPlan(p.plans) : null;
        const lo = p.plans[0];
        const isOpen = !!open[p.key];
        const svc = isService(p);
        const feats = svc ? serviceFeatures(t, p) : planFeatures(p, plan || p.plans[p.plans.length - 1]);
        const head = group === "all" && (i === 0 && svc ? "shop.h.services" : p === firstSticker && shown.some(isService) ? "shop.h.stickers" : "");
        return (
          <div key={p.key} style={{ display: "contents" }}>
          {head && <h2 className="ns-h3" style={{ margin: "6px 4px 0" }}>{t(head)}<span className="ns-sub" style={{ display: "block", fontSize: 12.5, fontWeight: 600 }}>{t(`${head}.sub`)}</span></h2>}
          <article className={`ns-item${on ? " on" : ""}`} data-testid={`shop-item-${p.key}`}>
            <button type="button" className="ns-item-row" role="checkbox" aria-checked={on} onClick={() => toggle(p)} data-testid={`shop-tick-${p.key}`}>
              <Tick on={on} />
              <ProductIcon product={p} />
              <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={{ fontWeight: 800, fontSize: 15.5 }}>{productName(t, p)}{svc && p.plan?.popular ? <span className="ns-pill ns-info" style={{ marginLeft: 6 }}>{t("shop.popular")}</span> : null}</span>
                <span className="ns-sub" style={{ fontSize: 12.5 }}>{productLine(t, p)}</span>
              </span>
              <span style={{ textAlign: "right", flex: "0 0 auto" }}>
                <span className="ns-price" style={{ display: "block", fontSize: 18 }}>{rupee(on ? plan.price_cents : lo.price_cents)}{on && mine.length > 1 ? ` ×${mine.length}` : ""}</span>
                <span className="ns-sub" style={{ fontSize: 11.5 }}>{on ? daysText(t, validityDays(plan)) : t(p.plans.length > 1 ? "shop.from" : "shop.forDays", { d: daysText(t, validityDays(lo)) })}</span>
              </span>
            </button>
            <div className="ns-row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 4, paddingLeft: 36 }}>
              {on && p.plans.length > 1 ? (
                <button type="button" className="ns-link" onClick={() => openSheet(p)} data-testid={`shop-change-${p.key}`}>{t("shop.planChange", { plan: plan.name })}</button>
              ) : !on && p.plans.length > 1 ? (
                <button type="button" className="ns-link" onClick={() => openSheet(p)} data-testid={`shop-plans-${p.key}`}>{t("shop.seePlans", { n: p.plans.length })}</button>
              ) : svc ? <span className="ns-sub" style={{ fontSize: 12.5, fontWeight: 700 }}>{(p.services || []).length > 1 ? t("shop.svcBundle", { n: p.services.length }) : t("shop.svcNoSticker")}</span>
                : <span className="ns-sub" style={{ fontSize: 12.5, fontWeight: 700 }}>{(plan || lo).name}</span>}
              {feats.length > 0 && (
                <button type="button" className="ns-link" aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [p.key]: !isOpen }))} data-testid={`shop-features-${p.key}`}>
                  {t("shop.viewFeatures")} <ChevronDown size={15} style={{ transform: isOpen ? "rotate(180deg)" : "none", transition: "transform .15s" }} />
                </button>
              )}
            </div>
            {isOpen && <FeatureList items={feats} testid={`shop-featlist-${p.key}`} />}
          </article>
          </div>
        );
      })}

      <StickyBar testid="shop-cartbar">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 12.5, opacity: 0.8, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} data-testid="shop-cart-names">
              {valid.length ? t(valid.length === 1 ? "shop.items1" : "shop.itemsN", { n: valid.length, names: names.join(", ") }) : t("shop.nothingYet")}
            </div>
            <div className="ns-price" style={{ fontSize: 22 }} data-testid="shop-total">{rupee(total)}</div>
          </div>
          <button type="button" className="ns-btn" disabled={!valid.length || plans.paused} onClick={() => nav("/checkout")} data-testid="shop-continue">
            {t("shop.continue")} <ArrowRight size={18} />
          </button>
      </StickyBar>

      <BottomSheet open={!!sp} onClose={() => setSheet(null)} title={sp ? t("shop.choosePlanFor", { name: productName(t, sp) }) : ""}>
        {sp && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingBottom: 8 }} role="radiogroup" aria-label={t("shop.plans")}>
            {sp.plans.map((pl) => (
              <div key={pl.id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <button type="button" className="ns-radio" role="radio" aria-checked={pick === pl.id} onClick={() => setPick(pl.id)} data-testid={`sheet-plan-${pl.code || pl.id}`}>
                  <span className="ns-dot" />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: "block", fontWeight: 800 }}>{pl.name}{pl.popular ? <span className="ns-pill ns-info" style={{ marginLeft: 6 }}>{t("shop.popular")}</span> : null}</span>
                    <span className="ns-sub" style={{ fontSize: 12.5 }}>{daysText(t, validityDays(pl))}{pl.description ? ` · ${pl.description}` : ""}</span>
                  </span>
                  <span className="ns-price" style={{ fontSize: 18 }}>{rupee(pl.price_cents)}</span>
                </button>
                {pick === pl.id && <FeatureList items={planFeatures(sp, pl)} />}
              </div>
            ))}
            <button type="button" className="ns-btn ns-btn-block" onClick={confirmSheet} data-testid="sheet-use-plan">
              {t("shop.usePlan", { price: rupee((sp.plans.find((x) => x.id === pick) || sp.plans[0]).price_cents) })}
            </button>
          </div>
        )}
      </BottomSheet>
    </div>
  );
}
