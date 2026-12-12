import { Capacitor } from "@capacitor/core";
import api from "@/lib/api";
import NekNative from "@/lib/neknative";

let started = false;
let lastToken = "";      // this phone's FCM token, once the OS has given it
const platform = (() => { try { return Capacitor.getPlatform(); } catch (_) { return "web"; } })();

// The token our backend can send to is always an FCM token. On Android the
// @capacitor/push-notifications "registration" event already gives the FCM token.
// On iOS that event gives the raw APNs token, so we ask the native side for the
// Firebase-minted FCM token instead (NekNative.getFcmToken, see AppDelegate +
// NekNativePlugin+Push.swift). Returns "" when push isn't set up (e.g. an iOS
// build without Firebase yet) so the caller just skips it.
async function resolveFcmToken(registrationValue) {
  if (platform === "ios") {
    try { const r = await NekNative.getFcmToken(); return (r && r.token) || ""; }
    catch (_) { return ""; }
  }
  return registrationValue || "";
}

// Register this device for FCM push and send the token to our backend, so the
// server can wake the phone with an "incoming call" notification even when the
// app is in the background or recently closed. No-op on the web.
export async function initPush(userId) {
  if (!userId) return;
  if (!Capacitor.isNativePlatform()) return;
  // Opt-out: a build without Firebase/FCM config (no google-services.json on
  // Android, no GoogleService-Info.plist on iOS) would CRASH on
  // PushNotifications.register(). Set REACT_APP_DISABLE_PUSH=1 in such a build
  // (e.g. a quick test APK/IPA) to skip push entirely. Real builds that ship the
  // Firebase config leave this unset so push works normally.
  if (process.env.REACT_APP_DISABLE_PUSH === "1") return;
  if (started) {
    // Another account signed in on this phone without the app being closed: the
    // phone's token is sent again, so its calls and alerts go to this account.
    if (lastToken) { try { await api.post("/me/push-token", { token: lastToken, platform }); } catch (_) { /* tried again at the next start */ } }
    return;
  }
  started = true;

  try {
    const { PushNotifications } = await import("@capacitor/push-notifications");

    let perm = await PushNotifications.checkPermissions();
    if (perm.receive === "prompt" || perm.receive === "prompt-with-rationale") {
      perm = await PushNotifications.requestPermissions();
    }
    if (perm.receive !== "granted") { started = false; return; }

    // High-importance channel so alerts show as a heads-up banner on the lock
    // screen WITH the phone's notification sound + vibration (WhatsApp-style).
    // The backend targets this channel id. Creating it again is a harmless no-op.
    //
    // Why "_v2": the first channel was created with sound:"default", which the
    // Capacitor plugin resolves to res/raw/default — a file that does not exist —
    // so Android made the channel SILENT. Android never lets an app change a
    // channel's sound after creation (even delete+recreate restores the old
    // settings), so the only fix is a new channel id. Leaving `sound` out makes
    // the channel use the system default notification sound.
    try { await PushNotifications.deleteChannel({ id: "nek_alerts" }); } catch (_) {}
    try {
      await PushNotifications.createChannel({
        id: "nek_alerts_v2", name: "Nek Sathi alerts",
        description: "Vehicle incidents, family alerts and SOS",
        importance: 5, visibility: 1, vibration: true, lights: true,
      });
    } catch (_) {}

    // Per-zone / per-tag ringtone channels. Each plays a bundled preset sound
    // (res/raw/<sound>.wav). The backend routes an alert to nek_ring_<preset>
    // when the zone/tag picked a non-default ringtone; "default" keeps using
    // nek_alerts_v2 (system sound). A channel's sound is fixed once created, so
    // these ids are stable.
    for (const [id, name, sound] of [
      ["nek_ring_siren", "Alert · Siren", "siren"],
      ["nek_ring_chime", "Alert · Chime", "chime"],
      ["nek_ring_bell", "Alert · Bell", "bell"],
      ["nek_ring_alert", "Alert · Alert", "alert"],
    ]) {
      try {
        await PushNotifications.createChannel({
          id, name, description: "Nek Sathi zone / tag alerts", sound,
          importance: 5, visibility: 1, vibration: true, lights: true,
        });
      } catch (_) {}
    }

    // Device token → backend (de-duped server-side).
    PushNotifications.addListener("registration", async (token) => {
      const fcm = await resolveFcmToken(token.value);
      if (!fcm) return;   // iOS without Firebase yet → nothing to send
      lastToken = fcm;
      try { await api.post("/me/push-token", { token: fcm, platform }); } catch (_) {}
    });
    PushNotifications.addListener("registrationError", () => { started = false; });

    // Foreground: the global IncomingCall poller handles a ringing call. A
    // sos_cancel ("Mark resolved") is forwarded to FamilyAlarm so the in-app
    // siren stops instantly instead of waiting for the next poll.
    PushNotifications.addListener("pushNotificationReceived", (notif) => {
      try {
        const type = notif && notif.data && notif.data.type;
        if (type === "sos_cancel") window.dispatchEvent(new CustomEvent("nk-sos-cancel"));
        // The app is open, so Android shows no notification and plays no sound:
        // play the sound the owner chose for this vehicle / tag / zone here.
        else if (notif && notif.data && notif.data.ringtone) {
          import("@/lib/alertSound").then((m) => m.ringForAlert(notif.data)).catch(() => {});
        }
      } catch (_) {}
    });

    // Tapped the notification → open the screen it points to (e.g. /incidents
    // for a wrong-parking alert, so "I AM COMING" is right there). Falls back
    // to the dashboard, where the IncomingCall listener shows a ringing call.
    PushNotifications.addListener("pushNotificationActionPerformed", (action) => {
      try {
        const url = (action && action.notification && action.notification.data && action.notification.data.action_url) || "/dashboard";
        if (window.location.pathname !== url) window.location.assign(url);
      } catch (_) {}
    });

    await PushNotifications.register();
  } catch (_) {
    started = false;
  }
}
