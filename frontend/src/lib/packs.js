// Packs (combos) made by the admin: several plans at one price.
import { useEffect, useState } from "react";
import api from "./api";
import { newUid } from "./cart";
import { packItemKey } from "./packMath";

export { packItemKey, packSavings } from "./packMath";

// null while loading, then the packs on sale (empty when there are none).
export function usePacks() {
  const [packs, setPacks] = useState(null);
  useEffect(() => {
    let live = true;
    api.get("/packs").then((r) => { if (live) setPacks(r.data?.items || []); }).catch(() => { if (live) setPacks([]); });
    return () => { live = false; };
  }, []);
  return packs;
}

// The basket lines of a pack: one per sticker or service, all marked with the pack.
export function packLines(pack) {
  const out = [];
  (pack.items || []).forEach((it) => {
    for (let i = 0; i < (it.qty || 1); i += 1) out.push({ uid: newUid(), key: packItemKey(it), plan_id: it.plan_id, pack: pack.id });
  });
  return out;
}

// "2 × Key tag" style lines for a pack card.
export const packItemText = (it) => `${it.qty > 1 ? `${it.qty} × ` : ""}${it.product}${it.kind !== "service" && it.plan_name ? ` (${it.plan_name})` : ""}`;
