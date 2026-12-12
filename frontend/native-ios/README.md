# Nek Sathi — iOS (Capacitor) build & App Store guide

This folder is the **source of truth** for the iOS native code, the same way
`native-android/` is for Android. The actual Xcode project (`frontend/ios/`) is
**generated** by `npx cap add ios` and is git-ignored; `scripts/apply-ios.cjs`
copies the files here into it.

Everything in this guide runs on a **Mac with Xcode** (iOS cannot be built on
Windows/Linux). Bundle id: **`com.neksathi.app`** (same as Android).

---

## What iOS v1 includes — and what it can't

| Works on iOS v1 | Not on iOS (Apple doesn't allow / out of scope for v1) |
|---|---|
| QR scan, scan page, private call-back, SOS button + location | **Theft protection** (wrong-unlock capture, SIM-change, Device Admin) — no iOS API |
| Family circle, live location sharing | **Background both-camera capture** — iOS forbids silent background camera |
| Papers + expiry reminders | **Siren until family stops** — iOS has no foreground-service equivalent |
| Plans / payments, promo codes, wallet | **Full-screen incoming-call overlay** (CallKit) — not built in v1; calls arrive as a push |
| **Face ID / Touch ID app lock** | Volume-button SOS, torch, custom ringtones |
| Push notifications (calls + alerts) via Firebase | |

The web/JS already guards every unavailable feature (`Capacitor.isNativePlatform()`
+ try/catch), so those just stay off on iOS — nothing crashes. **Tell the Slovak /
any client plainly: on iPhone the anti-theft feature is not available** (it's
Android-only, by Apple's rules).

---

## One-time prerequisites

1. A Mac with the latest **Xcode** and **CocoaPods** (`sudo gem install cocoapods`).
2. Your **Apple Developer account** (you already have it — the apps are in App Store Connect).
3. Node + the repo cloned, same as the Android build.

---

## Build steps (each new version)

From `frontend/`:

```bash
npm install
npm run build                 # builds the React web app into build/
npx cap add ios               # FIRST time only (creates frontend/ios/)
npx cap sync ios              # copies the web build + plugins into the iOS project
node scripts/apply-ios.cjs    # copies our Swift + sets Info.plist keys
npx pod-install ios           # or: cd ios/App && pod install
```

Then open the project in Xcode:

```bash
open ios/App/App.xcworkspace
```

### One-time setup inside Xcode (first build only)

1. **Add our Swift files to the target:** in the left panel drag
   `NekNativePlugin.swift` and `NekNativePlugin+Push.swift` (now sitting in
   `ios/App/App/`) into the **App** group, and tick the **App** target in the dialog.
   (`AppDelegate.swift` was overwritten in place, so it needs no adding.)
2. **Signing:** select the **App** target → *Signing & Capabilities* → pick your
   Team; confirm the bundle id is `com.neksathi.app`.
3. **Capabilities:** click **+ Capability** and add **Push Notifications**, then
   **Background Modes** and tick **Remote notifications**.
4. **Firebase (for push):** *File → Add Package Dependencies…* →
   `https://github.com/firebase/firebase-ios-sdk` → add **FirebaseMessaging** to
   the App target. (SPM is more reliable with Capacitor than adding Firebase via
   CocoaPods.)
5. **GoogleService-Info.plist:** see the Firebase section below; drag the file into
   the **App** group (tick the App target). **Never commit it** (git-ignored).

After the first time, a new version is just: `npm run build && npx cap sync ios &&
node scripts/apply-ios.cjs`, then bump the build number in Xcode and Archive.

---

## Firebase push (calls + alerts)

Our backend sends through Firebase Cloud Messaging, so iOS needs an FCM token.

1. **Firebase console** → your Nek Sathi project → *Add app* → **iOS**, bundle id
   `com.neksathi.app`. Download **GoogleService-Info.plist** and add it to the App
   target in Xcode.
2. **APNs key:** Apple Developer → *Certificates, IDs & Profiles → Keys → +* →
   enable **Apple Push Notifications service (APNs)** → download the `.p8` (once),
   note the **Key ID** and your **Team ID**.
3. In **Firebase → Project settings → Cloud Messaging → Apple app configuration**,
   upload that `.p8` with the Key ID + Team ID.
4. Our code does the rest: `AppDelegate.swift` configures Firebase and feeds the
   APNs token to it; `NekNativePlugin+Push.swift` returns the FCM token; `push.js`
   sends it to `/me/push-token` with `platform: "ios"`. The backend stores all FCM
   tokens together, so no backend change is needed.

**Ship a first build without push?** Skip steps above, don't add Firebase/the
GoogleService-Info.plist, delete `NekNativePlugin+Push.swift`, remove the Firebase
lines from `AppDelegate.swift`, and build with `REACT_APP_DISABLE_PUSH=1`. Face ID,
scan, SOS, family, papers and plans all still work; only push is off. Add push in
the next version.

---

## App Store Connect

1. **Create the app record:** App Store Connect → *Apps → +* → New App → iOS →
   name, primary language, bundle id `com.neksathi.app`, an SKU. (There is no
   "Nek Sathi" record yet.)
2. **Listing:** name, subtitle, description, keywords, support URL, **privacy
   policy URL** (required), and screenshots (6.7", 6.5", 5.5" iPhone sizes).
3. **Privacy "nutrition labels"** (App Privacy section) — declare at least:
   - **Location** (precise) — app functionality (SOS, nearby help); linked to the user.
   - **Camera/Photos** — app functionality (QR scan, safety photo).
   - **Contact info / identifiers** (phone, user id, device token) — app functionality.
   - Be honest about what's collected; this is reviewed.
4. **Upload the build:** Xcode → *Product → Archive* → *Distribute App → App Store
   Connect → Upload* (or use the **Transporter** app). The build appears in App
   Store Connect after processing.
5. **TestFlight** first (recommended): install on a real iPhone, check Face ID lock,
   scan, SOS, a test push. Then **Submit for Review**.

---

## Review notes to expect

- App Review will ask **why** you use location/camera and background modes — the
  usage strings in `Info.plist` answer most of it; keep them accurate.
- Because the Android app has anti-theft/Device-Admin behaviour, **do not** mention
  or imply those on the iOS listing — they aren't in the iOS build.
- Keep `GoogleService-Info.plist`, the `.p8` APNs key and signing certs out of git.
