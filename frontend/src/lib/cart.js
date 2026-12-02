// The "Buy a QR" basket: one line per sticker the customer wants. Kept in the
// browser so a reload or going back does not empty it. Each line is
// { uid, key (product), plan_id, ref_id (an existing vehicle/tag, optional), value (number plate or tag name) }.
import { useCallback, useEffect, useState } from "react";

const KEY = "ns_cart_v1";
const EVT = "ns-cart";

export function readCart() {
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) || "[]");
    return Array.isArray(v) ? v.filter((l) => l && l.key && l.plan_id) : [];
  } catch { return []; }
}

export function writeCart(lines) {
  try { window.localStorage.setItem(KEY, JSON.stringify(lines || [])); } catch { /* private mode: the cart lives in memory only */ }
  memory = lines || [];
  try { window.dispatchEvent(new Event(EVT)); } catch { /* ignore */ }
}

let memory = null;
const current = () => {
  const stored = readCart();
  return stored.length || memory === null ? stored : memory;
};

export const newUid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export function useCart() {
  const [lines, setLines] = useState(current);
  useEffect(() => {
    const on = () => setLines(current());
    window.addEventListener(EVT, on);
    window.addEventListener("storage", on);
    return () => { window.removeEventListener(EVT, on); window.removeEventListener("storage", on); };
  }, []);
  const save = useCallback((next) => writeCart(typeof next === "function" ? next(current()) : next), []);
  return [lines, save];
}

export const clearCart = () => writeCart([]);
