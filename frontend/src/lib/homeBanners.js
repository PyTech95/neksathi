// The admin's pictures for the slider on the Home screen
// (backend: routers/admin/banners.py). The list is small: each picture is
// fetched from its own link and kept by the phone.

const KEY = "ns_home_banners_v1";

// Where a tap may go: a page of the app ("/shop") or an https web address.
export function safeLink(v) {
  const s = String(v || "").trim();
  if (/^\/(?!\/)[A-Za-z0-9/_\-?=&%.]*$/.test(s)) return s;
  if (/^https:\/\/[^\s<>"'\\]+$/i.test(s)) return s;
  return "";
}

const ownPath = (v) => typeof v === "string" && v.startsWith("/public/home-banners/");

// What the server sent, with anything unexpected dropped.
export function cleanBanners(data) {
  const items = (Array.isArray(data?.items) ? data.items : [])
    .filter((b) => b && b.id && typeof b.image === "string" && b.image.startsWith("/public/home-banners/"))
    .map((b) => ({ id: String(b.id), title: String(b.title || "").slice(0, 120), link: safeLink(b.link), image: b.image,
      // the banner's own pictures for a tablet and for a computer, when it has them
      ...(ownPath(b.image_tablet) ? { image_tablet: b.image_tablet } : {}), ...(ownPath(b.image_desktop) ? { image_desktop: b.image_desktop } : {}) }));
  return { items, builtin: data?.builtin !== false };
}

// The last list this phone saw, so Home can show it at once the next time.
export function readBanners() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null");
    return v && Array.isArray(v.items) ? cleanBanners(v) : null;
  } catch (e) { return null; }
}

export function saveBanners(v) {
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) { /* storage full or switched off */ }
}

// The slides to show. The admin's banners come first. The app's own slides
// follow, unless the admin switched them off. With no banner to show, the
// app's own slides are always there, so the slider is never empty.
export function slidesOf(ban, own, apiBase, hidden) {
  const mine = (ban?.items || [])
    .filter((b) => !(hidden && hidden.has(b.id)))
    .map((b) => ({ k: `b-${b.id}`, id: b.id, img: `${apiBase}${b.image}`, title: b.title, link: b.link,
      ...(b.image_tablet ? { imgTablet: `${apiBase}${b.image_tablet}` } : {}), ...(b.image_desktop ? { imgDesktop: `${apiBase}${b.image_desktop}` } : {}) }));
  return mine.length && ban.builtin === false ? mine : [...mine, ...own];
}
