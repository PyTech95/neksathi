import Foundation
import Capacitor
import FirebaseMessaging

// FCM push token for iOS (src/lib/push.js calls NekNative.getFcmToken() on iOS).
//
// Why a custom method instead of @capacitor/push-notifications' token: on iOS that
// plugin hands back the raw APNs token, but our backend sends through Firebase Cloud
// Messaging (fcm_tokens), which needs the FCM registration token. Firebase maps the
// APNs token (set in AppDelegate) to an FCM token; Messaging.messaging().token(...)
// returns it once APNs registration is done.
//
// This file imports FirebaseMessaging, so it is only part of the build when you have
// set Firebase up (GoogleService-Info.plist + the Firebase pods added by
// scripts/apply-ios.cjs). To ship a first build WITHOUT push, delete this file and
// the Firebase lines from AppDelegate.swift — biometric Face ID still works, and
// push.js just logs that push is off.
extension NekNativePlugin {
    @objc func getFcmToken(_ call: CAPPluginCall) {
        Messaging.messaging().token { token, error in
            if let token = token, !token.isEmpty {
                call.resolve(["token": token])
            } else {
                call.reject(error?.localizedDescription ?? "no_token", "no_token")
            }
        }
    }
}
