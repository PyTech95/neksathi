#!/usr/bin/env node
/*
 * apply-ios.cjs — the iOS twin of apply-native.cjs.
 *
 * Run it on a Mac AFTER `npx cap add ios` and `npx cap sync ios`, from frontend/:
 *     node scripts/apply-ios.cjs
 *
 * It copies our Swift source (native-ios/App/*.swift) into the generated Xcode
 * project (ios/App/App/) and adds the Info.plist permission strings the app needs.
 * It NEVER touches GoogleService-Info.plist, signing keys or the bundle id.
 *
 * Two things it deliberately does NOT do (Xcode must, and the guide explains):
 *   1. Add the two new NekNativePlugin*.swift files to the App target — drag them
 *      into the "App" group in Xcode once (AppDelegate.swift is overwritten in place,
 *      so it needs no adding).
 *   2. Add the Firebase SDK (use Swift Package Manager in Xcode) and tick the Push
 *      Notifications + Background Modes capabilities.
 *
 * Mac-only: it shells out to /usr/libexec/PlistBuddy for Info.plist edits.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const src = path.join(root, 'native-ios', 'App');
const appDir = path.join(root, 'ios', 'App', 'App');
const plist = path.join(appDir, 'Info.plist');
const plistBuddy = '/usr/libexec/PlistBuddy';

function die(msg) { console.error('\n[apply-ios] ERROR: ' + msg + '\n'); process.exit(1); }

if (process.platform !== 'darwin') {
  die('iOS builds only work on a Mac. Run this on macOS with Xcode installed.');
}
if (!fs.existsSync(appDir)) {
  die('ios/App/App not found. Run "npx cap add ios" and "npx cap sync ios" first (from frontend/).');
}
if (!fs.existsSync(src)) die('native-ios/App not found next to this script.');

// 1) Copy our Swift files into the Xcode project.
console.log('[apply-ios] copying Swift sources into ios/App/App/:');
let copiedNewPlugin = false;
for (const f of fs.readdirSync(src)) {
  if (!f.endsWith('.swift')) continue;
  const to = path.join(appDir, f);
  const isNew = !fs.existsSync(to);
  fs.copyFileSync(path.join(src, f), to);
  console.log('  ' + f + (isNew ? '   (NEW — add it to the App target in Xcode)' : '   (overwritten)'));
  if (isNew && f.startsWith('NekNativePlugin')) copiedNewPlugin = true;
}

// 2) Info.plist permission strings + background mode for push. Idempotent: set the
//    value if the key is missing, leave any you have already customised.
if (!fs.existsSync(plist)) die('Info.plist not found at ' + plist);

function plistGetExists(entry) {
  try { execFileSync(plistBuddy, ['-c', 'Print :' + entry, plist], { stdio: 'pipe' }); return true; }
  catch (_) { return false; }
}
function plistAddString(key, value) {
  if (plistGetExists(key)) { console.log('  kept ' + key); return; }
  execFileSync(plistBuddy, ['-c', `Add :${key} string ${JSON.stringify(value)}`, plist]);
  console.log('  added ' + key);
}

console.log('[apply-ios] Info.plist usage descriptions:');
plistAddString('NSCameraUsageDescription',
  'Nek Sathi uses the camera to scan QR codes and, in an emergency, to take a safety photo.');
plistAddString('NSLocationWhenInUseUsageDescription',
  'Nek Sathi uses your location to share it during an SOS and to show nearby help.');
plistAddString('NSFaceIDUsageDescription',
  'Nek Sathi uses Face ID to lock the app so only you can open it.');
plistAddString('NSMotionUsageDescription',
  'Nek Sathi uses motion to help detect a possible crash.');
plistAddString('NSPhotoLibraryAddUsageDescription',
  'Nek Sathi can save a safety photo to your photo library.');

// Background mode: remote-notification (push while backgrounded).
try {
  if (!plistGetExists('UIBackgroundModes')) {
    execFileSync(plistBuddy, ['-c', 'Add :UIBackgroundModes array', plist]);
  }
  // add "remote-notification" if not already present
  let has = false;
  try {
    const out = execFileSync(plistBuddy, ['-c', 'Print :UIBackgroundModes', plist], { stdio: 'pipe' }).toString();
    has = out.includes('remote-notification');
  } catch (_) {}
  if (!has) {
    execFileSync(plistBuddy, ['-c', 'Add :UIBackgroundModes: string remote-notification', plist]);
    console.log('  added UIBackgroundModes: remote-notification');
  } else {
    console.log('  kept UIBackgroundModes (remote-notification already present)');
  }
} catch (e) {
  console.log('  WARNING: could not set UIBackgroundModes (' + e.message + ') — add it in Xcode.');
}

// 3) Warnings / reminders.
if (!fs.existsSync(path.join(appDir, 'GoogleService-Info.plist'))) {
  console.log('\n[apply-ios] WARNING: ios/App/App/GoogleService-Info.plist is missing.');
  console.log('  Push (calls + alerts) will not work until you download it from the Firebase');
  console.log('  console (iOS app, bundle id com.neksathi.app) and add it to the App target.');
  console.log('  It is git-ignored — never commit it.');
}
if (copiedNewPlugin) {
  console.log('\n[apply-ios] NEXT, in Xcode (once):');
  console.log('  • Drag NekNativePlugin.swift and NekNativePlugin+Push.swift into the "App"');
  console.log('    group, ticking the "App" target, so they get compiled.');
  console.log('  • Add Firebase via File → Add Package Dependencies → https://github.com/firebase/firebase-ios-sdk');
  console.log('    and add FirebaseMessaging to the App target.');
  console.log('  • Signing & Capabilities → + Capability → add "Push Notifications" and');
  console.log('    "Background Modes" (tick Remote notifications).');
  console.log('  See native-ios/README.md for the full step-by-step.');
}
console.log('\n[apply-ios] done.');
