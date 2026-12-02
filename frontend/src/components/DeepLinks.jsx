// In the app: open the right page when the app was opened by a link.
//
//  - A new sticker scanned with the phone camera ("…/claim/NS-…") opens
//    "Activate my QR" with that sticker already found.
//  - If the app was not on the phone, the scan page sent the person to the Play
//    Store with the sticker in the install referrer. On the first start after
//    the install the app reads it and opens the same page.
// A person who is not logged in is taken to the mobile-number login first and
// comes back to the page (see Protected in App.js).
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import NekNative from "@/lib/neknative";
import { appPathFromUrl, claimFromReferrer } from "@/lib/appLink";

const REF_DONE = "ns_install_ref_done";
const wait = (ms) => new Promise((r) => setTimeout(() => r(null), ms));

export default function DeepLinks() {
  const nav = useNavigate();
  useEffect(() => {
    let native = false;
    try { native = Capacitor.isNativePlatform(); } catch { /* web */ }
    if (!native) return undefined;
    let handle = null;
    let last = "";
    const go = (url) => {
      const path = appPathFromUrl(url);
      if (!path || url === last) return false;
      last = url;
      nav(path);
      return true;
    };
    (async () => {
      let opened = false;
      try {
        const { App } = await import("@capacitor/app");
        handle = await App.addListener("appUrlOpen", (e) => go(e?.url));
        const launch = await App.getLaunchUrl();
        let seen = "";
        try { seen = sessionStorage.getItem("ns_launch_url") || ""; } catch { /* fine */ }
        if (launch?.url && launch.url !== seen) {
          try { sessionStorage.setItem("ns_launch_url", launch.url); } catch { /* fine */ }
          opened = go(launch.url);
        }
      } catch { /* an older app build without the plugin */ }

      // The sticker scanned before the install, once.
      let done = true;
      try { done = localStorage.getItem(REF_DONE) === "1"; } catch { /* fine */ }
      if (done) return;
      try {
        const r = await Promise.race([NekNative.installReferrer(), wait(5000)]);
        if (r === null) return;                       // no answer yet: ask again at the next start
        try { localStorage.setItem(REF_DONE, "1"); } catch { /* fine */ }
        const serial = claimFromReferrer(r?.referrer);
        if (serial && !opened) nav(`/activate?serial=${encodeURIComponent(serial)}`);
      } catch {
        try { localStorage.setItem(REF_DONE, "1"); } catch { /* fine */ }   // an older app build: nothing to read
      }
    })();
    return () => { try { handle?.remove(); } catch { /* ignore */ } };
  }, [nav]);
  return null;
}
