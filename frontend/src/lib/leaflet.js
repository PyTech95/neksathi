// Lazy-loads Leaflet (OpenStreetMap) once and resolves window.L.
//
// The map code comes from a CDN, and a phone is often offline for a moment. So
// a failed load is never final: it is tried again (a second CDN on every other
// try, a longer wait each time, and at once when the phone comes back online).
// Before, one failed load was remembered for as long as the app stayed open,
// so the maps stayed empty until the app was closed and opened again.
const SOURCES = [
  "https://unpkg.com/leaflet@1.9.4/dist/",
  "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/",
];
let promise;

// The base map tiles — defined in ONE place so the provider / look can be
// changed everywhere at once. CARTO "Voyager": a clean, modern, free basemap
// (OpenStreetMap data with CARTO styling). It is visually distinct from the raw
// OpenStreetMap tiles and far more reliable for in-app use than OSM's own tile
// server, which rate-limits / blocks app traffic (that was the "map not working"
// problem). Call baseTiles(L).addTo(map) wherever a map is created.
export function baseTiles(L) {
  return L.tileLayer(
    "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
    { subdomains: "abcd", maxZoom: 20, attribution: "© OpenStreetMap, © CARTO" }
  );
}

export function loadLeaflet() {
  if (typeof window !== "undefined" && window.L) return Promise.resolve(window.L);
  if (promise) return promise;
  promise = new Promise((resolve) => {
    let tries = 0;
    let loading = false;
    let timer = null;
    const done = () => { window.removeEventListener("online", attempt); resolve(window.L); };
    const later = () => { loading = false; clearTimeout(timer); timer = setTimeout(attempt, Math.min(30000, 1500 * tries)); };
    function attempt() {
      if (window.L) { done(); return; }
      if (loading) return;
      loading = true;
      clearTimeout(timer);
      const base = SOURCES[tries % SOURCES.length];
      tries += 1;
      if (!document.querySelector(`link[href="${base}leaflet.css"]`)) {
        const css = document.createElement("link");
        css.rel = "stylesheet";
        css.href = `${base}leaflet.css`;
        document.head.appendChild(css);
      }
      const s = document.createElement("script");
      s.src = `${base}leaflet.js`;
      s.async = true;
      s.onload = () => { if (window.L) done(); else { s.remove(); later(); } };
      s.onerror = () => { s.remove(); later(); };
      document.body.appendChild(s);
    }
    window.addEventListener("online", attempt);
    attempt();
  });
  return promise;
}
