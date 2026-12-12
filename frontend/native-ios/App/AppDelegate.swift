import UIKit
import Capacitor
// Firebase push. Remove these two imports (and the FirebaseApp / Messaging lines
// below) if you build a first version WITHOUT push — Face ID still works.
import FirebaseCore
import FirebaseMessaging

// This REPLACES the AppDelegate.swift that `npx cap add ios` generates. It is the
// stock Capacitor 6 AppDelegate plus Firebase Cloud Messaging wiring, so iOS push
// tokens become FCM tokens our backend can send to (see NekNativePlugin+Push.swift).
// scripts/apply-ios.cjs copies this file into ios/App/App/AppDelegate.swift after
// `cap add ios`.
@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate, MessagingDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Firebase. Requires GoogleService-Info.plist in ios/App/App/ (download it
        // from the Firebase console → iOS app, bundle id com.neksathi.app). Never
        // commit that file — it is git-ignored like Android's google-services.json.
        FirebaseApp.configure()
        Messaging.messaging().delegate = self
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {}
    func applicationDidEnterBackground(_ application: UIApplication) {}
    func applicationWillEnterForeground(_ application: UIApplication) {}
    func applicationDidBecomeActive(_ application: UIApplication) {}
    func applicationWillTerminate(_ application: UIApplication) {}

    func application(_ app: UIApplication, open url: URL,
                     options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity,
                     restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity,
                                                          restorationHandler: restorationHandler)
    }

    // --- Remote notifications -------------------------------------------------
    func application(_ application: UIApplication,
                     didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        // Hand the APNs token to Firebase so it can mint an FCM token...
        Messaging.messaging().apnsToken = deviceToken
        // ...and still let @capacitor/push-notifications see it (keeps that plugin working).
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication,
                     didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

    // FCM token refreshed. push.js fetches it on demand via NekNative.getFcmToken(),
    // so there is nothing to do here except keep the delegate conformance.
    func messaging(_ messaging: Messaging, didReceiveRegistrationToken fcmToken: String?) {}
}
