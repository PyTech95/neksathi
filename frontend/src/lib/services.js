// Which safety services the user has (theft, family, zones, sos_plus, road) and
// the plans that sell them. One shared copy for the whole app session.
import { useCallback, useEffect, useState } from "react";
import api from "@/lib/api";
import { readCart, writeCart, newUid } from "@/lib/cart";

let cache = null;          // { services, subscriptions, plans }
let loading = null;
const listeners = new Set();

// The signed-in account: a different login never sees the last one's services.
const who = () => { try { return localStorage.getItem("nk_token") || ""; } catch { return ""; } };

async function load(force = false) {
  if (cache && cache.who !== who()) { cache = null; force = true; }
  if (cache && !force) return cache;
  if (loading && !force) return loading;
  const me = who();
  loading = Promise.all([
    api.get("/me/services").then((r) => r.data).catch(() => null),
    api.get("/service-plans").then((r) => r.data?.items || []).catch(() => []),
  ]).then(([mine, plans]) => {
    cache = { services: mine?.services || null, subscriptions: mine?.subscriptions || [], plans, known: !!mine, who: me };
    loading = null;
    listeners.forEach((f) => f(cache));
    return cache;
  });
  return loading;
}

export const refreshServices = () => load(true);

export function useServices() {
  const [state, setState] = useState(cache);
  useEffect(() => {
    listeners.add(setState);
    load().then(setState);
    return () => { listeners.delete(setState); };
  }, []);
  // Unknown (older server / offline) counts as "has it": never lock a screen by mistake.
  const has = useCallback((key) => !state || !state.known || !!state.services?.[key]?.active, [state]);
  return { ...(state || { services: null, subscriptions: [], plans: [] }), ready: !!state, has };
}

// The cheapest plan with just this service, and the cheapest bundle that has it.
export function offersFor(plans, key) {
  const withIt = (plans || []).filter((p) => (p.services || []).includes(key)).sort((a, b) => a.price_cents - b.price_cents);
  return { single: withIt.find((p) => p.services.length === 1) || null, bundle: withIt.find((p) => p.services.length > 1) || null, any: withIt[0] || null };
}

// Put a service plan in the basket (once) and return the checkout path.
export function addServiceToCart(plan) {
  const key = `svc_${plan.id}`;
  const lines = readCart();
  if (!lines.some((l) => l.key === key)) writeCart([...lines, { uid: newUid(), key, plan_id: plan.id }]);
  return "/checkout";
}
