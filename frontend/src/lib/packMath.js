// Packs (combos) in the basket: which packs are whole, and what each of their
// lines saves. The same sums as the server (backend/app/routers/packs.py), so
// the total on screen is the amount charged.

// The product key of a pack item, as used in the basket ("car", "keys", "svc_<plan id>").
export const packItemKey = (it) => (it.kind === "service" ? `svc_${it.plan_id}` : it.type);

// rows: [{ uid, key, plan_id, pack, price }] in basket order (price in paise).
// Returns { save: {uid: paise}, complete: {packId: {pack, saving}}, broken: [packId] }.
export function packSavings(rows, packs) {
  const save = {};
  const complete = {};
  const broken = [];
  const ids = [...new Set(rows.map((r) => r.pack).filter(Boolean))];
  ids.forEach((id) => {
    const pack = (packs || []).find((p) => p.id === id);
    const group = rows.filter((r) => r.pack === id);
    const want = {};
    (pack?.items || []).forEach((it) => { const k = `${packItemKey(it)}|${it.plan_id}`; want[k] = (want[k] || 0) + (it.qty || 1); });
    const have = {};
    group.forEach((r) => { const k = `${r.key}|${r.plan_id}`; have[k] = (have[k] || 0) + 1; });
    const same = !!pack && Object.keys(want).length === Object.keys(have).length && Object.keys(want).every((k) => want[k] === have[k]);
    if (!same) { broken.push(id); return; }
    const total = group.reduce((s, r) => s + r.price, 0);
    const disc = Math.max(0, total - (pack.price_cents || 0));
    let left = disc;
    const share = {};
    group.forEach((r) => { share[r.uid] = total ? Math.floor((disc * r.price) / total) : 0; left -= share[r.uid]; });
    if (left) {                       // rounding: the rest goes on the dearest line
      let top = group[0];
      group.forEach((r) => { if (r.price - share[r.uid] > top.price - share[top.uid]) top = r; });
      share[top.uid] += left;
    }
    Object.assign(save, share);
    complete[id] = { pack, saving: disc };
  });
  return { save, complete, broken };
}
