import Foundation
import Capacitor
import LocalAuthentication

// iOS side of the custom "NekNative" Capacitor plugin.
//
// The Android plugin (native-android/.../NekNativePlugin.java) has ~42 methods,
// most of them for features iOS does not allow (anti-theft Device Admin, SIM-change
// detection, background both-camera capture, a foreground-service siren, torch,
// custom ringtones, a full-screen call overlay). On the web/JS side EVERY one of
// those calls is already guarded by `Capacitor.isNativePlatform()` and wrapped in
// try/catch (see src/lib/theft.js, callsetup.js, native.js), so on iOS the methods
// we do NOT implement here simply reject with UNIMPLEMENTED and the app degrades
// gracefully — theft protection, volume-SOS, torch and the call overlay just stay
// off on iOS.
//
// What we DO implement for iOS v1:
//   • biometricStatus / biometricCheck  — Face ID / Touch ID app lock (src/lib/appLock.js)
//   • getFcmToken                       — FCM push token (src/lib/push.js); see NekNativePlugin+Push.swift
//
// Capacitor 6 auto-registers this plugin because it is exposed to the Objective-C
// runtime (@objc(NekNativePlugin)) and conforms to CAPBridgedPlugin — no manual
// registerPlugin call is needed (unlike Android's MainActivity).
@objc(NekNativePlugin)
public class NekNativePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NekNativePlugin"
    public let jsName = "NekNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "biometricStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "biometricCheck", returnType: CAPPluginReturnPromise),
        // Implemented in NekNativePlugin+Push.swift. If you build WITHOUT Firebase
        // (push disabled), that file is absent and this method rejects — push.js
        // catches it and the app still runs; only push is off.
        CAPPluginMethod(name: "getFcmToken", returnType: CAPPluginReturnPromise)
    ]

    // Returns { available: Bool, reason: "ok"|"none_enrolled"|"no_hardware"|"unavailable" }
    // Mirrors the Android biometricStatus contract read by appLock.js lockStatus().
    @objc func biometricStatus(_ call: CAPPluginCall) {
        let ctx = LAContext()
        var err: NSError?
        let ok = ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &err)
        var reason = "unavailable"
        if ok {
            reason = "ok"
        } else if let e = err {
            switch LAError.Code(rawValue: e.code) {
            case .some(.biometryNotEnrolled): reason = "none_enrolled"
            case .some(.biometryNotAvailable): reason = "no_hardware"
            default: reason = "unavailable"
            }
        }
        call.resolve(["available": ok, "reason": reason])
    }

    // Shows the Face ID / Touch ID sheet (falls back to the device passcode, which
    // mirrors Android's DEVICE_CREDENTIAL). Resolves { ok: true } or rejects with a
    // code appLock.js askFinger() understands: "cancel" | "lockout" | "error" | "unavailable".
    @objc func biometricCheck(_ call: CAPPluginCall) {
        let reasonText = call.getString("title") ?? "Nek Sathi"
        let ctx = LAContext()
        var err: NSError?
        // .deviceOwnerAuthentication = biometrics OR passcode fallback.
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &err) else {
            call.reject("unavailable", "unavailable")
            return
        }
        ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reasonText) { success, error in
            if success {
                call.resolve(["ok": true])
                return
            }
            var why = "error"
            if let e = error as NSError? {
                switch LAError.Code(rawValue: e.code) {
                case .some(.userCancel), .some(.systemCancel), .some(.appCancel):
                    why = "cancel"
                case .some(.biometryLockout):
                    why = "lockout"
                default:
                    why = "error"
                }
            }
            call.reject(why, why)
        }
    }
}
