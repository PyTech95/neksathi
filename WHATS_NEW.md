# December 2026: the intruder/theft alert now SHOWS on family phones, not only the siren

**Where:** Theft protection. Android app (needs a new build).

**The problem:** On a wrong-unlock (theft) event, family phones rang the siren but no visible notification appeared — so the family could not tap through to the intruder photo and location. Cause: the siren push opens the full-screen siren screen (app comes to the foreground), and Android/FCM does not auto-display a notification-block message while the app is in the foreground. There was no code to build that notification itself, so it was swallowed. The same hid the alert on the owner's own phone.

**The fix:** The app now builds the theft/intruder alert notification itself (a high-importance "Safety alerts" heads-up on the `nek_alerts_v2` channel), so it shows in every state — foreground (siren up), background, or app killed — on the owner's phone and on every family phone. Tapping it opens Nek Sathi; the intruder photo (front + back) and location are on the Family page.

**Needs a new app build** (versionCode bumps automatically). The backend part was already deployed.

---

# December 2026: a detected crash records a short video and sends it to the family and the Super Admin

**Where:** Safety → Crash detection (part of Road safety). App and website.

**What happens when a crash is detected**

1. The red countdown screen opens (20 seconds, as before) and the phone **starts recording at once**: the **back camera for 8 seconds, then the front camera for 7 seconds** (15 seconds in all, with sound). The screen says so: "Recording video: back camera … It is sent with the SOS to your family and Nek Sathi. 'I'm OK' deletes it."
2. **"I'm OK"**: the recording stops and nothing is kept or sent.
3. **No answer, or "Send SOS now"**: the SOS goes out as before, and the two clips are sent with it. If "Send SOS now" is pressed early the SOS goes at once and the clips follow when the recording ends.

A phone app can open only one camera at a time, so the two cameras are recorded one after the other, not together.

**Who can watch**

- **Every member of the sender's family circle**: on Family, the active SOS shows **Back camera** and **Front camera** buttons (also in the SOS pop-up). They get one notification: "Video from Sunil's crash".
- **The sender**: Safety → Recent SOS activity.
- **The Super Admin**: Admin → dashboard → SOS users → the SOS row says "crash detected" and has the two buttons. Super Admins get a notification. Other admins see that videos exist but cannot open them. **Every viewing by an admin is written to the activity log.**
- Nobody else: a person outside the family is refused.

**Also**

- A clip is sent in small pieces, so a server upload limit does not stop it, and a piece that fails is sent again.
- If one camera cannot be used the other clip is still sent; if neither can, the SOS goes without a video and a front photo is taken as before.
- Fixed on the way: a recorded clip could not be played back at all (its address was written with a codec list that broke it).
- A crash SOS is now named "Crash SOS" / "(crash detected)", not "quick SOS".

API: `sos_event_id`, `camera`, `source` on `POST /user/sos-video` and `/user/sos-video/init`; `videos` on `/family/active-sos`, `/me/sos-events`, `/admin/sos-events`; new `GET /family/sos/{id}/video/{video_id}` and `GET /admin/sos-video/{id}` (Super Admin).

Tests: 10 new backend tests (`tests/test_crash_video.py`), 11 frontend tests, and a browser journey of 26 checks with a stand-in camera at 390 px and 360 px dark. **Not tried on a real phone**: please do one test (shake or tap the phone hard with crash detection on, wait for the countdown to end) before telling users. Needs a new APK/AAB. The privacy policy should say that a crash records a short video and who can see it.

# December 2026: business card page: a picture in the header

**Where:** Smart QR → your digital card → Edit → under **Logo** there is now **Header image (optional)**.

- Choose a picture and save. It fills the band across the top of your public card page (the page people see when they scan the card's QR). Your logo sits on top of it, as before.
- A wide picture looks best, for example 1200 × 450. The picture is made smaller before it is saved, so the page stays fast.
- The cross on the picture removes it; the header is then the plain red band again.

The page could already show such a picture; only the place to add one was missing in the editor. No server change.

Tests: browser journey of 10 checks at 390 px and 1366 px (add, save, public page, remove).

# December 2026: Live tracking: "Start Drive" answers at once and the speed moves

**Where:** a vehicle → Live tracking and speed.

**What was wrong (found in the code; it could not be run on a phone here):**

1. After **Start Drive** the page waited for a first GPS fix with nothing on the screen. In the Android app that wait has no limit and can take half a minute indoors, so the button looked dead.
2. In the Android app a new location came only about **every 10 seconds** (the location plugin's fixed pace). The speed number stood still for long stretches, so the drive looked broken.

**Now:**

- **Start Drive** switches to **Stop Drive** and "Live · recording" at once. The button shows "Starting…" for the moment the phone asks for permission.
- Until the first fix the page says **"Recording. Looking for GPS…"** and the speed shows "—", not a false 0. After 20 seconds without a fix it says what to do (go outdoors or near a window, keep Location on). If the signal is lost during a drive it says so and keeps recording.
- In the Android app the location now comes about **once a second**, so the speed and the trail move as you drive. The slower source stays as a fallback.
- If location is not allowed or is switched off, the reason is shown, with **Open location settings** in the app, and the drive is not left running.

Needs a new APK/AAB for the app. Tests: 5 new frontend tests and a browser journey of 14 checks at 390 px and 360 px dark (start, first fix, moving, stop, second drive, location not allowed, no fix for 20 s). **Please try one real drive on a phone**: that is the only real proof of the once-a-second speed.

# December 2026: a tag sticker carries the tag's own name; admin can add a kind with "+"

**The problem:** tag stickers all carried the same words. A stock sticker for keys, a bag or a wallet looked the same, and a customer's own tag sticker said "IF FOUND, PLEASE RETURN" for most tags.

**Now the red band of a tag sticker says what it is for:**

| Kind chosen | On the sticker |
|---|---|
| Keys | **Key Safety QR** |
| Wallet / Documents | **Wallet Safety QR** |
| Luggage / Bag | **Bag Safety QR** |
| Pet | **Pet Safety QR** |
| Mobile / Gadget | **Mobile Safety QR** |
| Child / Kid | **Child Safety QR** |
| Elderly / Senior | **Senior Safety QR** |
| Cycle | **Cycle Safety QR** |
| Other | Safety QR Tag |

- A vehicle sticker is unchanged: it says **Vehicle Safety QR** (Car, Bike and the others).
- This is used everywhere a tag sticker is made: a print job's box file, the older quick batch (its tag stickers used to say "Vehicle Safety QR"), a customer's own tag sticker and an order's sticker.

**"+" to add a kind** (Admin → QR stickers → Stickers and boxes → New print job): next to **Kind** there is a **+** button. Type a name, for example Helmet, and press Add. The kind is kept for next time, sits in the list before "Other", and its stickers say "Helmet Safety QR". The form shows **Printed on the sticker: …** for the kind chosen. A kind you added can be removed with **Remove this kind**; the built-in kinds stay.

API: `GET/POST/DELETE /admin/qr/kinds` (admin only). Added kinds are kept in `app_settings` (`sticker_kinds`).

Tests: 35 new backend tests (`tests/test_sticker_kinds.py`), 3 frontend tests, and a browser journey of 20 checks at 1366 px and 360 px dark. The words can be changed in one place (`app/services/sticker_kinds.py`).

# December 2026: Safety and Family pages are short now: every part opens on a tap

**Where:** Safety and Family (app and website).

**The problem:** every part of these pages was open at once, so they were very long on a phone.

**Now:** each part is a row with its name and a small arrow. Tap the row and it opens; tap again and it closes.

- **Safety**, behind rows: Flash light signal, Reach safely timer, Fake call, SOS recipients, Live Location Sharing, Nearby Police Stations, Nearby Hospitals, Surround Audio Recording, Important Helplines, Recent SOS activity.
- **Safety**, left as they were: the **SOS button and the siren** (they must be one tap away), Crash detection and This week's driving (each is one short line), and the links to Helplines, Safe Zones and Lost phone.
- **Family**, behind rows: Intruder alerts, Place alerts, Place alert rules, Check-in history, Weekly safety digest. The family box, an active SOS and the members list stay open.
- **Nothing important is hidden:**
  - A part that is running shows **On** on its row and opens by itself: a live location share, a running timer, a recording, the flash light, a fake call.
  - **Recent SOS activity** opens by itself and shows "1 active" while an SOS is not marked safe.
  - **SOS recipients** opens by itself with a red mark when nobody is chosen.
  - Intruder alerts and Place alerts show how many there are.
- A part that is closed keeps working (a live share or a recording goes on).
- What you opened is remembered while the app stays open.

Tests: browser journey of 32 checks at 390 px, 360 px dark and 1440 px.

# December 2026: permissions screen no longer cut by the phone's bars (Android app)

**Where:** the "Allow Nek Sathi to protect you" screen of the Android app.

- **The problem:** on newer phones (Android 15 and up) the screen was drawn under the phone's own bars: the first lines sat under the status bar while scrolling, and the last row and the **Later** button sat under the navigation bar and were cut.
- **The fix:** the screen now keeps clear of both bars, so every row and the Later button can be read and pressed.
- The same care was added to the two other full screens of the app that are drawn the same way: the **incoming call** screen (Accept / Decline) and the **SOS alert** screen, whose bottom buttons were close to the same bar.

Needs a new APK/AAB. It could not be run on a phone here; the new code was only compile-checked.

# December 2026: Nearby Hospitals, with a map

**Where:** Safety → Nearby Hospitals → Find near me (under Nearby Police Stations).

- A map with your place and the hospitals around you, and a list of the nearest ones with the distance, a **call** button when the map data has the phone number, and **directions** in Google Maps.
- It works the same way as the police stations: an answer is kept for a week for everyone near that place, a second server is asked when the first fails, and when nothing can be fetched the error line has **Try again** and **Search in Google Maps**.
- The hospitals come from OpenStreetMap. A hospital that is not on that map will not show; Google Maps has more.

API: `GET /safety/nearby-hospitals?lat=&lng=&radius=` (same answer shape as `nearby-police`). New collection `hospital_cache`.

Tests: 2 new backend tests; the browser journey now also presses the hospital card (21 checks).

# December 2026: Nearby Police Stations no longer fails with "Could not fetch"

**Where:** Safety → Nearby Police Stations (website and app; the fix is on the server).

- **The problem:** "Could not fetch nearby police stations. Try again." The stations come from free public OpenStreetMap servers. Of the three the server asked, two had moved to new addresses and the third does not allow apps and blocks callers that ask often.
- **Now:** two servers that allow apps are asked (overpass.private.coffee and maps.vk.com). The second is asked at once if the first fails, and alongside it if the first is slow.
- **An answer is kept for a week** and used for anyone within about 1 km of the same place, with the distances measured from where they stand. So most searches no longer need the outside servers at all.
- **If no server answers,** an older answer from up to about 5 km away is given, not an error.
- **If nothing at all is known for the place,** the error line now also has **Search in Google Maps**, which opens Google Maps on "police station near me".
- Up to 200 stations are read and the nearest 20 shown (before: the first 40 the server happened to list, which in a big city could miss the nearest one).

API: `GET /safety/nearby-police` is unchanged for the app; the answer may carry `stale: true`. New index on `police_cache`.

Tests: 17 new backend tests (`tests/test_nearby_police.py`); browser journey with stand-in map servers at 1366, 390 and 360 px (16 checks each). The real outside servers cannot be reached from the test machine, so the first real search after deploy is the proof.

# December 2026: Nearby Police Stations map no longer stays empty

**Where:** Safety → Nearby Police Stations → Find near me.

- **The problem:** the list of stations came, but the map box above it stayed white. It happened on the second press of "Find near me", and on the first press too if another map (Family, Track, Safe zones) had been opened earlier in the same visit. The very first press after opening the app worked, which is why it looked fine earlier.
- **The cause:** the map was drawn straight from the button, before its box was on the page. When the map code was already in memory this ran too early and found no box.
- **The fix:** the map is now drawn after its box is on the page, every time. The other maps in the app were already made this way and are not changed.
- Station names in a pin's note are now shown as plain text.

Checked in a browser at 390 px, 360 px dark and 1440 px: first, second and third press, a map opened before, a slow answer, and leaving and coming back. The street picture itself comes from OpenStreetMap on a real phone; in the test a stand-in picture was used.

# December 2026: payment history on the distributor page

**Where:** Admin → Distributors → open a distributor. A new **Payment history** box sits under the counters.

- It lists the money that distributor has paid in, newest first: **Added by admin** (cash, bank, UPI, with the note and reference number), **Online recharge**, **Received from distributor** (for a sub-distributor), and **Removed by admin** (a correction). Each line shows the date and time, who entered it, the amount and the wallet balance after it.
- The line on top shows **Received so far**, **Taken back by admin** (only when there is any) and **Wallet balance now**.
- The newest five payments show first; **Show all N payments** opens the rest. **Add money / full wallet** opens the distributor's wallet page (sales, commission, withdrawals and CSV are there, as before).
- Sales and commission are not in this list on purpose: it answers "what has this distributor paid us".
- An admin who cannot open wallets (no Distributors or Finance right) does not see the box.

API: `GET /admin/wallets/dealer/{id}?type=payments` (also accepts several entry types joined by commas); the wallet summary has a new `removed_paise`. No database change.

Tests: 1 new backend test (`test_payment_history_lists_only_money_paid_in`), and the page checked in a browser at 1440 px and 360 px.

# December 2026: every sticker has its own QR; two scans for a car; distributor approval

Changed after the team's discussion: the "packet" idea (one QR on 2 or 3 stickers) is gone.

**How it works now**

- **Every sticker has its own QR.** Nothing readable is printed on a sticker (no number).
- **Print job** (Admin → QR stickers → Stickers and boxes → New print job): how many stickers, how many in one box. The stickers are in company stock at once. Up to 20,000 stickers a job and 10,000 in a box.
- **Print file:** one file for each box. The box label (with its QR) is on top of the first sheet, the stickers below it, four in a row. The press cuts them, puts them in the box and sticks the label on the box. A big box prints in sheets of 200.
- **Give a box:** scan the box label, choose the distributor. **Only that distributor (or a sub-distributor of theirs) can activate its stickers.** A sticker still in company stock or from another distributor is refused, so nobody can sell past the boxes given to them.
- **Activation takes the stickers of one vehicle, scanned one by one:** a car (and any other vehicle) two, front and back; a bike two and, if wanted, a third for the helmet; a tag one and, if wanted, a second. Any stickers from the box will do. All of them open the same vehicle when scanned.
- **Distributor sells** (Sell to a customer): scans the stickers, fills the customer and the plan, customer's OTP, done. The plan is charged once, for the vehicle.
- **Customer activates alone** (app → Activate my QR): scans the stickers, enters the vehicle number, chooses the plan and taps **Send for approval**. They see "Waiting for approval from Nek Sathi" and "If it is not approved in 24 hours, contact …" (the WhatsApp number from Admin → Enquiries; the distributor is not named). Nothing is active yet and the stickers are kept for this request.
- **Distributor approves** (Distributor home → Waiting for your approval, with a notification): **Accept** if they sold the stickers (the plan price leaves their wallet, as in any sale; low balance keeps the request waiting) or **Reject** (nothing is charged, the stickers are free again). The customer gets a message either way.
- **Admin sees every request** (Stickers and boxes → Waiting for approval, counted by distributor) and can accept or reject for the distributor.
- **Website and app orders** (Admin → QR orders → Activate stock stickers): the admin scans stickers from company stock for the order (two for a vehicle). They are active for that customer at once; then the parcel is sent. "Take off" undoes it before sending. The customer's order page no longer talks about printing ("Order received", "Stickers ready").
- **Find a sticker:** scan any sticker: where it is, which vehicle it is on, the other stickers on that vehicle, and everything that happened to it.

**Removed or changed from the build earlier the same day:** "stickers in one packet", "print the number under the QR" and the "no press check" tick are gone from the form (new jobs: one QR per sticker, no number, straight into stock). The "sold outside the boxes given" list is gone, because that is not possible any more. Jobs made the old way (packets, waiting at the press) still work.

New API: `POST/GET /me/activations`, `DELETE /me/activations/{id}`, `GET /dealer/activations`, `POST /dealer/activations/{id}/accept|reject`, `GET /admin/qr/activations`, `POST /admin/qr/activations/{id}/accept|reject`. Changed: `/dealer/assign/start` and `/qr/claim` take `extra_serials`; `/admin/orders/{id}/packet` takes `values`; `/qr/find` says `needs_approval`; `/dealer/qr/lookup` refuses company stock. A distributor app built before this cannot sell a vehicle (it scans one sticker): build the new app.

Tests: 304 backend (11 new for activation, 15 rewritten for boxes), 54 frontend, and the whole journey in a browser (59 checks at desktop and phone size, light and dark).

# December 2026: Cashfree payment from the Android app ("Broken Link! https://localhost/ is not enabled or approved")

**What was wrong:** inside the app every page has the address `https://localhost`. Cashfree opens checkout only from an approved website address (`neksathi.in` is approved), so the pop-up inside the app showed "Broken Link". The website itself was fine.

**The fix:** the app no longer opens Cashfree on its own page. On "Pay" it opens the website's new pay page (`https://neksathi.in/pay/start`) in the phone's browser; that page starts Cashfree's checkout from the approved address. After the payment Cashfree returns to `https://neksathi.in/pay/return`, which shows "Back to the Nek Sathi app" (English and Hindi) and opens the app. Back in the app, the same screen asks the server whether the order is paid (the server asks Cashfree) and finishes the order. If Android closed the app in between, the return link opens the app on the payment result page instead.

- Works the same for every payment in the app: Buy a QR / cart, recharge, a distributor's customer payment and distributor wallet recharge.
- Coming back without paying shows "Payment is not completed yet" and Pay can be tapped again.
- The website keeps its pop-up checkout exactly as before. Razorpay is unchanged.
- No new plugin and no change in the Android project (the `neksathi://open/…` link the app already had is used).
- Needs both: the website deployed (new pages) and a new app build (the app's Pay button). An app build made before this change keeps showing the error.

Files: `frontend/src/lib/pay.js`, `pages/PayStart.jsx` (new), `App.js`, `lib/appLink.js`, `components/DeepLinks.jsx`, `backend/app/routers/commerce.py` (`pay_page` in every checkout answer). Tests: 6 new frontend tests, 1 new backend test.

# December 2026: packets, boxes and print jobs (sticker stock run like SIM cards)

The problem: 5,000 stickers go to distributors in bundles, a vehicle needs 2 stickers (a bike 3 with the helmet), nothing readable was printed on a sticker, so nobody could say which sticker was with whom, and a distributor who sold past his bundle could not be counted.

The fix, in three words: **packet, box, print job.**

- **Packet** = one QR (one number, `NS-2612-000123`) printed on 2 or 3 identical stickers for one vehicle or item. Any one sticker is scanned once and the whole packet is active; the other stickers open the same vehicle. The packet number is printed small under the QR.
- **Box** = a set of packets (100 by default) with its own label (`BX-2612-0001`) and a QR on the label.
- **Print job** = what the press gets (`PJ-0001`).

**Admin → QR stickers → Packets and boxes**
1. **New print job**: what it is for (Car 2 stickers, Bike 3, Tag 2: can be changed), how many packets, packets in one box. Numbers are made by the server and never repeat.
2. **Files for the press**: job slip (packing rules in English and Hindi, a table to count the boxes), box labels, and the sticker sheet one box at a time. On the sheet one strip is one packet: its label and its stickers, so stickers of two packets cannot be mixed. A CSV is there for a press that prints from data. Every download of the sticker file is recorded, and a second download asks first.
3. **Receive**: until a box is received back, its packets are "At the press" and cannot be activated, sold or given by anyone (a sticker that leaves the press on its own is useless). Scan the box label, then one or more packets from inside; a packet of another box is refused ("The packing is mixed up").
4. **Give a box to a distributor**: scan the label, choose the distributor. The box is not opened. Take back, Block (lost or stolen) and Unblock are on the same screen. A spoiled packet is marked Void.
5. **Find a packet**: scan any sticker or type the number or 6-digit code: where it is now and everything that happened to it (made, sent to press, received, given, sold, activated, to whom, for which vehicle).
6. **Sold outside the boxes given** (overflow): when a distributor sells a packet from company stock that was never given to him, the sale goes through, is counted as his, and shows in this list.

**Everywhere else**
- **Distributor → Home → My boxes**: each box with packets left and sold. Selling is the same as before: scan any sticker of the packet.
- **Admin → QR orders → Send a stock packet**: an online order can be sent a ready packet from company stock (scan it on the order). Nothing is printed for that order; the packet's QR becomes the customer's QR and the order moves to Printed. "Take off" undoes a wrong packet before the parcel is sent.
- **Admin → Distributors**: the QR count opens that distributor's boxes. **Dashboard**: "At the press" is in the stock chart. **Search**: a box number opens the box.
- **Customer**: scanning a sticker whose box is not received yet shows "Not ready yet" (English and Hindi).
- The old "Generate" form stays as "Quick batch (no packets or boxes)" and old stickers work as before.
- Fixed on the way: the "Print N copies" chip on QR orders never showed (the list did not send the number).

New API (all admin unless said): `POST/GET /admin/qr/print-jobs`, `GET /admin/qr/print-jobs/{id}`, `POST …/sent`, `GET …/export.csv`, `POST …/print-ticket`, `GET …/print.html`, `POST …/receive-all`, `GET /admin/qr/boxes`, `GET /admin/qr/boxes/{box}`, `POST /admin/qr/boxes/receive`, `POST /admin/qr/boxes/{box}/give | take-back | block`, `POST /admin/qr/packets/void`, `GET /admin/qr/packet`, `GET /admin/qr/overflow`, `POST/DELETE /admin/orders/{id}/packet`, `GET /dealer/boxes` (distributor). 14 new backend tests.

# December 2026: new scan page layout

What a stranger sees after scanning a sticker (`/scan/…`) is laid out again, from the design Rajeev sent.

- **Top bar:** one language choice ("English ▾", eight languages) in place of the EN / हिं switch. Same on tag scan pages (`/t/…`).
- **First screen:** vehicle card (plate, name, type, "Location ready | Owner's number stays private"), the owner's note, "How can we help? / Choose an option below", then the reasons as raised tiles, two in a row. All reasons are kept (8 for a car); Emergency is first. The tiles share the space left on the screen, so the whole screen fits one phone screen (checked at 360 × 680).
- **Alert form:** fits one phone screen. Small vehicle card, one reason row with Change, the photo as a small whole picture with "Take again", message, mobile number, then Alert owner. Call owner and Video call sit side by side.
- **Emergency:** Call 112 and "Send emergency alert" are both on the first screen; the PM RAHAT and Good Samaritan notes moved below the buttons.
- **Problem solved:** when the person taps "Yes" (satisfied), a "Chat on WhatsApp" button shows at once and opens our WhatsApp directly. It needs the WhatsApp number in Admin → Enquiries → Set up.

# December 2026: five admin panel changes

- **Packs:** "Add items" now opens a list with checkboxes. Tick several items and add them in one tap (before, one item at a time).
- **Alerts:** the alerts table has its own page (Safety → Alerts, `/admin/alerts`) and is no longer at the bottom of the Dashboard. The "Alerts (24 hours)" card on the Dashboard opens it.
- **Dashboard:** Trends (the four charts with Today / 7 days / 30 days) is the first thing on the page. An active SOS still shows in red above it.
- **Users:** the Status column and the Suspend button stay in view on a wide table, so the button is never cut off. A long email is shortened with "…" (the full email shows on hover).
- **Intruder captures:** every photo shows whole (never cropped) in a taller box, and a tap opens it full screen.

# December 2026: third full check before the report

All pages and flows were run again on the real server with a test database: API journeys (0 failures), 153 read endpoints, 341 access checks, 21 hand-driven steps, all 99 app screens in English and in Hindi + dark on the smallest phone, and 104 screens on 22 device sizes. One thing was found and fixed: on a 280 px folded phone the Alerts page scrolled 2 px sideways when an alert title had a long vehicle number (the title wraps now).

# December 2026: responsive check on all device sizes (website and app)

Every screen was opened with real data and resized through 22 device sizes: folded phone 280, small phones 320 to 375, tall phones 390 to 430, landscape phones, small tablet 600, iPad 768 / 820 / 1024, unfolded fold 884, laptops 1280 / 1366 and desktops 1440 / 1920. Website 19 pages, public 9, customer 39, admin 29, distributor 6, organisation 2 (104 screens, 2,288 checks in English + light; 54 app screens again in Hindi + dark). Checked: sideways scroll, anything sticking out of the screen, text cut without "…", buttons too small to tap, and the end of a page hidden behind the bottom bar. The script is `tools/e2e/responsive.cjs`.

Fixed:
- **Website home, How it works and Download scrolled sideways on tablets and landscape phones** (768 to 1024 px): a story picture pushed its grid wider than the screen.
- **Folded phone (280 px)**: the phone mock-up and its circle on the website, the admin Team and Referral report cards, and every card grid (`.nk-cardgrid` and six more grids) were wider than the screen; they shrink now. On Home the item names were cut to a few letters ("DL…"); the status now goes under the full name.
- **Buttons too small to tap** on phones and tablets: admin tabs and filters, small buttons ("Copy", "Open map"), the EN / हिं switch, the menu button, the website story arrows are at least 36 px high; switches and small text links ("View details", crash detection switch, customer source link) have a larger invisible tap area. Desktop looks the same.

# December 2026: second whole-app check, three more fixes

A second pass, done differently from the first: a scan of all backend code for names used without an import, all text keys used by the app against the English and Hindi lists (1,552 keys in each, none missing), every write endpoint (241) called with data built from its own schema, 341 access checks (a customer, a distributor or a visitor without login cannot read or change what is not theirs), all 99 screens in Hindi + dark on the smallest phone width with real data, and seven more journeys by hand (reset password, My papers, Activate my QR, timer, fake call, lost mode, scan languages). The native patch script was run on a throwaway Android project.

Fixed:
- **Connecting Google Drive would crash** (a missing import in `routers/integrations.py`). A new test fails if any backend file uses a name it does not import.
- **Changing a vehicle plan's code to one already in use** gave a server error; now it answers "Plan code already exists".
- **The built-in admin account** (`admin@safeqr.com`, password known from the code) is switched off at server start when it still has the built-in password and another admin exists. Before, it only asked for a new password at the next login, which a stranger could also do. The only admin of a new install is left alone. To use that account again, another admin switches it on in Admin → Team and sets a new password, or set `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `backend/.env`.

# December 2026: whole-app test with a real server, and four fixes it found

The real backend was run on an in-memory database and the real app was driven in a phone-size browser: every GET endpoint (153), every screen for customer (39), admin (29), distributor (6), organisation (2) and public pages (23), and the main journeys end to end (OTP login → Buy a QR → pay → scan → emergency alert → owner's Alerts; activate a shop sticker; distributor sale; reset password; school tag). The scripts are in `tools/e2e/` (see its README).

Fixed:
- **One mobile number could become two accounts.** A distributor sale saved the customer's number in a different spelling from the OTP login, so (a) a customer who bought from a distributor and then logged in got a new, empty account, and (b) an app user who bought from a distributor did not see the new sticker. Now both find the same account whatever the spelling. Pairs that already exist are joined at the customer's next OTP login: the stickers, plans, papers and orders of the second phone-only account move to the account being used (an account with a password, a real email or a family circle is never touched).
- **Emergency alert needed a photo.** On the scan page the "Send emergency alert" button stayed off until a photo was taken, also when the camera was refused. Now an emergency alert goes without a photo (the photo is still asked for). Other reasons still need a photo, as before.
- **Live tracking page failed with a server error** when a location point had no speed (the first point of a vehicle, or a phone that reports no speed). Such points are saved and read as 0 km/h now.
- **Maps stayed empty until the app was restarted** if the map code failed to load once (a moment without internet). It is tried again by itself, also from a second CDN, and at once when the phone is back online.
- The old failing backend test (`test_blocked_numbers`) used the real database by mistake; it is fixed, so the whole suite passes.

# December 2026: safe-trip timer, fake call, sticker note, parked spot, accident help, missing poster, six more scan languages

**Safety page**
- **Reach safely timer**: choose 15 min, 30 min, 1 hr or 2 hr (and where you are going), then "Start the timer". "I am safe" ends it quietly; "15 minutes more" adds time. If the time ends, the phone gets a reminder; two minutes later the SOS family gets the normal SOS alert ("did not check in") with the last known place. The server keeps the time, so it works with the app closed or the phone off. It needs at least one SOS recipient, like the SOS button.
- **Fake call**: a caller name and 10 sec / 1 min / 5 min; the phone then rings with a full call screen (Decline / Answer, then a call timer). Nothing is sent anywhere. The app must stay open while waiting.
- **This week's driving**: over-speed alerts of each family member in the last 7 days and the top speed. The weekly family recap message also has an "Over-speed alerts" line. Counting starts from this update.

**Vehicle page**
- **Where I parked**: "Save where I parked" (with an optional "Level 2, pillar B4"), later "Show the way" opens the map.
- **Note on my sticker**: a short note ("Back in 10 minutes") for 1 hour, 3 hours or until removed. People who scan the sticker see it first. **Blood group** (optional): shown only on the Emergency screen of the scan page.
- **Lost mode on → "Get help finding it"** (vehicles and tags): "Share a poster" makes a picture (STOLEN VEHICLE / MISSING / LOST, photo, name, last seen, the QR) for WhatsApp; "Tell the community" posts it in Community and notifies the members (once in 12 hours for one item).

**Scan page (what a stranger sees)**
- The owner's note on top.
- **Emergency**: a "Call 112" button, the owner's blood group if given, and the Government's PM RAHAT scheme (cashless treatment up to ₹1.5 lakh for 7 days at listed hospitals).
- **Language box**: English, Hindi and now Punjabi, Marathi, Gujarati, Bengali, Tamil and Telugu for the main words of the scan page (what is wrong, the buttons, what happens next). A phone set to one of these languages opens in it. Please have a native speaker read each one once.

Sharing a vehicle with another person ("temporary driver") was already in the app, so it was not built again.

Server: new file `routers/extras.py` (`/api/me/safe-timer…`, `/api/vehicles/{id}/extras|parked|scan-info`, `/api/me/lost-alert`, `/api/me/public-link`, `/api/me/driving-week`), a 30-second background job for the timer, SOS source `timer`, `owner_note` and `blood_group` on the public QR lookup, over-speed events kept in `speed_events`. The backend must be restarted.

# December 2026: a new sticker's first scan opens the app or the Play Store

- **A new, not yet activated sticker** scanned with an Android phone's camera now shows "New Nek Sathi QR" with one red button, **Open the app**, and tries to open it by itself. If the app is on the phone it opens on "Activate my QR" with that sticker already found. If it is not, the Play Store opens; after Install and the mobile-number login, the app opens on the same sticker (the Play Store passes it along). "Activate on this website" stays as the second choice; an iPhone or a computer sees the website form as before.
- **A sticker that was bought online or sold by a distributor** asks on its first scans: "Is this your sticker?" with "Yes, it is mine. Open the app" and "No, I want to contact the owner". The owner's answer ends the question; it also ends by itself after three showings. Stickers from before this update never ask.
- **neksathi.in/app**: a short link for a printed "Get the app" QR. An Android phone goes to the Play Store, anything else to the download page. The download page now has "Get it on Google Play" (it had an old APK file link).
- App build: links `neksathi://open/…` and `https://neksathi.in/claim/…` open the app (new manifest entries), and the app reads the Play Store install referrer once (new library `installreferrer`, added by `scripts/apply-native.cjs`). These two need the new app build; the web pages work as soon as the server is updated.
- Server: `first_scan` on `GET /api/public/qr/{id}` and `/api/public/tag/{id}`; `POST /api/public/qr/{id}/first-scan` and `/api/public/tag/{id}/first-scan` with `{mine}`.
- To open the app straight from the camera with no tap at all, the website must publish `/.well-known/assetlinks.json` with the app's signing certificate (SHA-256 from Play Console → App integrity). Not added yet: the certificate value is needed.

# December 2026: reset password with mobile number or email

- **Reset password** has one box: "Mobile number or email". The 6-digit code goes to what the person typed, and to the other one too when the account has it (a real email, a verified mobile number), with the same code on both. A distributor whose number was typed by the admin can reset with that number.
- The code is shown on screen only in preview mode (no SMS gateway and no email server set up). If the email server is set up and the sending fails, the code is no longer shown on screen.
- An account made with only a mobile number has no real email: the stand-in address ("98…@phone.…") is no longer shown in Settings or on bills, and no mail is sent to it. Settings → Edit profile → Email says what adding an email is for.
- Server: `POST /api/auth/forgot-password` and `/verify` take `identifier` (email or mobile); `email` still works for older app builds.

# December 2026: My papers with reminders, torch signal, first-run tour, 3 stickers per vehicle

- **My papers** (More → My papers, side menu, and "Papers for this vehicle" on a vehicle page): keep Insurance, Pollution (PUC), Registration (RC), Driving licence, Permit, Fitness or any other paper. For each: which vehicle, the last valid day, the number and a photo. The list shows "Ended. Renew it", "Ends in 5 days" or "200 days left", the nearest date first. The app sends a reminder 30, 7 and 1 day before a paper ends, on the day, and once after (can be switched off for each paper). Free for every user.
  - Server: `GET/POST /api/me/documents`, `GET/PUT/DELETE /api/me/documents/{id}`; reminders are sent by the six-hourly background job.
- **Flash light signal** (Safety page): "Start" blinks the phone torch so people nearby can find you; it also blinks by itself when an SOS is sent (a tick box switches this off). Needs the new app build; it stops by itself after 2 minutes.
- **First-time tour**: a new user sees four short screens once (Get a QR, Someone scans it, In danger? One tap, Keep your family close) with Next and Skip, then the "What is your name?" box.
- **Stickers per vehicle**: Admin → Vehicle QR plans → "Stickers for one vehicle" (1 to 5; for example 3 = front glass, back glass, dashboard). The customer sees it in the plan; QR orders shows "Print 3 copies" and the sticker PDF has one page for each copy (the same QR on each).
- The plan-ending push now opens My plans.
- Video call from a scan (vehicle and tag) was already in the app; nothing changed there. IVR calling is not part of the app.

# December 2026: second ease-of-use pass (scan page, admin getting started, distributor hints)

- **Stranger who scans a QR**: "Emergency" is now the first button (it was sixth), then Wrong parking and the rest.
- **Admin dashboard → "Getting started"**: a short list with ticks (make a vehicle plan, a tag plan, a safety service plan, QR stickers, add a distributor; a pack is optional). Each open step has a button that opens the right page. The list hides itself when all are done.
- **Admin → QR stickers** (was "Car QR"): one word everywhere ("distributor", not "dealer"); "Make new QR stickers", "Give stock to a distributor".
- **Distributor**: the Sell page shows the three steps (1 Choose · 2 Customer · 3 OTP); the home page says so when there is no unused sticker, and that a safety service can still be sold.
- **Customer**: "QR orders" says "Buy a QR" (the same words as everywhere); the vehicle page goes back to "My plans".

# December 2026: packs (combos), Settings tab for distributors, quick actions

- **Packs**: Admin → **Packs** → "Create a pack". Choose the items (any vehicle QR plan, tag QR plan or safety service, with quantity for stickers), set one price for all of them; the page shows what the customer saves. A pack can be marked "Most popular", switched off, or deleted (a pack that was bought is only switched off). A pack hides itself while one of its plans is off sale.
  - **App**: "Buy a QR" shows "Packs: more for less" first (and a "Packs" filter). "Add this pack" puts all its items in the basket; the bar and Checkout show the pack price and "Pack saving". The customer fills the vehicle number or tag name for each sticker as usual and pays once. If an item of the pack is removed, the rest are charged at their normal price.
  - **Website**: the home page shows the packs on sale with "Get this pack"; after login the customer lands on Buy a QR with the pack added.
  - Server: `GET /api/packs`, `GET/POST/PUT/DELETE /api/admin/packs`; cart items take `pack_id`; orders keep `pack_id`, `pack_name`, `pack_discount_paise`; the quote takes `price_paise`.
- **Distributor and organisation apps: the last tab is "Settings"** (was Profile). The page has My profile (photo, details), App (Appearance, Language) and Account (Change password, Help, Logout), in the same look as the customer's Settings. The customer app already had the Settings tab.
- **"What do you want to do?"** big buttons on the admin dashboard (Make QR stickers, QR orders, Distributors, Plans and prices, Create a pack, Customers) and on the distributor home (Sell to a customer, My customers, My wallet, Sub-distributors, Settings).
- A page opened before login (for example a pack link) opens again after the OTP login.

# December 2026: full walk-through — simpler first steps, distributors sell everything, admin plan tabs

**Customer app**
- **The app opens on one box: your mobile number.** Login is by OTP; the password login is one link below ("Have a password?"). Staff pages (admin, distributor, organisation) still open the password login.
- **A new user is asked only one thing: their name** (a sheet on Home: "Welcome! What is your name?", with "Later"). They land on Home, not on Settings.
- **Buy a QR and Activate my QR are everywhere a new user looks**: Home, More, the side menu, and the empty "My vehicles" and "Tags" screens.
- Side menu and desktop menu: "Temporary circles" and "Incidents" removed; "Plans" opens My plans; "Support" opens Help.
- Icons marked red were invisible in the light theme (Family "Join a circle", Safe zones, Safety cards and others): they show again.
- Scanner: a plain message when the camera cannot open (no raw browser error). OTP screen: the phone number is readable in the light theme.
- Digital card pages and the theft page: Hinglish and technical lines rewritten in plain English.

**Distributor app**
- **"Sell to a customer"** (was "Assign a QR"): first choose what is being sold — **Vehicle QR**, **Tag QR** (phone, laptop, child, patient, person, pet, bag, luggage, keys, doorbell, staff ID) or **Safety service** (no sticker). The plans shown are the ones admin made for that product. Cash comes out of the wallet and commission is paid as before; "Customer pays online" works for all three.
- "My customers" also lists the tags and safety services sold.

**Admin**
- **One row of tabs on the plan pages**: Vehicle QR plans · Tag QR plans · Safety services, so every product and service has its own plans one tap apart.
- **QR batch → "Make it for"**: pick a distributor and the new stickers go straight into their stock (no second "assign" step). "Company stock" keeps the old behaviour.

**Server**
- `POST /api/dealer/assign/start` takes `kind` (`vehicle` default, `tag`, `service`), `tag_type`, `item_name`; a service needs no `serial_no`. `GET /api/dealer/assignments` adds `others` (tags and services sold). `POST /api/admin/qr/generate-bulk` takes `vendor_id`. Older apps keep working (no `kind` = vehicle).
- A distributor's service sale is not written as an online service order, so revenue is not counted twice.

# December 2026: bottom of pages, Share button, QR and bill downloads in the app

- **The end of every page is above the bottom menu** on every phone (tall Xiaomi / Oppo / Realme and short Pixel alike). The page height was fixed to the screen, so the room kept for the bottom menu was not at the end of the page; on Buy a QR the last item (Staff ID) stayed under the black bar.
- **Share opens the phone's share sheet** (WhatsApp, Telegram, SMS, email…) in the app: Refer & earn and the business card QR. It used to copy the link instead.
- **Downloads work in the app**: QR sticker PNG / PDF (vehicle and tag), business card QR, payment bill, wallet / admin CSV files. In the app the file is saved in **Downloads › Nek Sathi**, a "Saved" message shows and the file opens. On the website it downloads as before.
- **Side menu (☰ next to the language switch) is readable in the light theme**: it was always dark, so its dark text could not be seen (for example on a scanned QR page in the browser). It now follows the theme, the red "Launch Nek Sathi" button shows again, and the list scrolls on short phones.
- **Payment bill is a PDF**: Settings → Transactions → a payment → "Download bill (PDF)". On the website there is also "Print bill".
- Needs a new APK / AAB (new native code for saving and sharing). An older app says "Please update the Nek Sathi app to save files."

# December 2026: safety services on their own, no code on stickers, screen fixes

- **Safety services sold on their own or as a bundle** (no sticker needed): Phone theft protection, Family and live location, Safe zones, SOS plus (volume-button SOS, SOS video), Road safety (crash and over-speed alert).
  - **Admin → Safety services** (new menu item, needs the "plans" right): make a plan, tick one service for a single plan or several for a bundle, set price, days, feature lines, "Most popular", order. Switch a plan off or delete it (a plan someone bought is only switched off). Recent purchases are listed with a Refund button (marks it refunded and takes the days back; return the money from the payment gateway as usual).
  - **Admin → Vehicle plans / Tag plans**: new "Also unlocks these safety services" tick boxes. Plans made before this change unlock every service (shown with all boxes ticked), so nobody loses anything. New plans start with all ticked; untick what the plan should not include.
  - **Customer**: "Buy a QR" shows "Safety services" first, then "QR stickers". Services go in the same basket and the same single payment; a basket with only services does not ask for an address. The service starts the moment the payment is complete; buying again adds days after the current end. "My plans" shows each service with days left, Renew or Get.
  - **Locked screens**: Phone theft protection (adding a new phone), creating a family circle, creating a safe zone, volume-button SOS, SOS video and crash detection show a short "Get …" card with the price instead. **Basic SOS (alert family with location and photo) stays free.** Joining a family or a zone with a code stays free. A phone already protected keeps its lock and siren; volume SOS / crash alert already turned on can still be turned off.
  - Server: `GET /api/service-plans`, `GET /api/me/services`, `GET/POST/PUT/DELETE /api/admin/service-plans`, `GET /api/admin/service-orders`, `POST /api/admin/service-orders/{id}/refund`; the cart takes `{"kind": "service", "id": <plan id>}`; vehicle and tag plans accept `services`. Service sales are counted in admin revenue, refunds and the revenue CSV.
- **No 6-digit code or NS serial is printed anywhere**: the customer's QR card, admin order stickers (PNG / PDF) and bulk stock stickers show only the QR. Activation is by scanning only (customer "Activate my QR" and distributor "Assign a QR to a customer"). Serials still show on admin / distributor / organisation stock lists, for stock keeping only.
- **Greeting shows the full name** ("Good morning, Sunil Kumar") on Home and Help.
- **The bell opens the Alert feed directly** (one tap, no drop-down); the red count clears once the feed is opened.
- **Bottom bars never cover the last item**: the total bar on Buy a QR and the Pay bar on Checkout leave room for the last row (e.g. Staff ID) on every phone. The coupon "Apply" button no longer breaks into two lines on small phones.
- **No screen is cut off or slides sideways** on small phones (320–430 px): grids, long values (vehicle page) and sound names now wrap inside the screen.
- No native change: the website updates with the server build; build a new APK / AAB so the app carries the new screens.

# December 2026: one short Settings page (Profile tab is now Settings)

- **Bottom menu: "Profile" is now "Settings"** (gear icon). Everything about the account and the app is in it.
- **Settings is one short list** instead of a long page: the profile card on top (photo, name, mobile with Verified, email) with **Edit profile**, then rows grouped as Notifications and sounds, App, Plans and money, Account, and Log out / Delete account. Each row shows its current value and opens a small sheet only when tapped.
- **Edit profile** is its own screen: photo, name, mobile (verify with code), email (verify with code), Save.
- **Notifications** in one place: app, WhatsApp, email, vehicle alerts, over-speed, offers. Each switch saves at once (no Save button).
- **Call ringtone: one setting** (there were two that disagreed). In the app: phone's ringtone, Nek Sathi siren or your own sound from the phone, each with a play button; the same ringtone now rings with the app open or closed. On the website: the in-browser tones or an uploaded file.
- **Appearance** (Light / Dark / System) and **Language** (English / हिंदी) show the current choice and open only when tapped. **Change password** opens only when tapped.
- Fixes: ringtone names were invisible (white text) in light theme; the number in the verify pop-ups was invisible in light theme.
- Needs a new APK for the call ringtone to ring through the phone with the app open (older apps keep the in-app tone).

# December 2026: your own alert sound (custom ringtone from the phone)

- **Every place with a sound choice now has "My own sound"**: the customer picks any audio file on their phone (a song, a recording) and it becomes the alert sound. The built-in sounds stay: phone's normal sound, Siren, Chime, Bell, Alert. Every choice has a ▶ play button to hear it first.
- **Each vehicle has its own alert sound** (new): vehicle page → "Alert sound for this vehicle". Car and bike can ring differently, so the owner knows which one was scanned. Saved straight away.
- **Each tag** (tag page → Edit → Alert sound) and **each safe zone** (zone form → Alert sound for this zone): same choices, saved with the form.
- **Call ringtone** (Settings): "My own sound" now opens the phone's files too (any song or recording), not only the phone's ringtone list.
- How it works: the app copies the file to the phone's Notifications / Nek Sathi folder (long MP3 / WAV songs are cut to the first 30 seconds, files over 20 MB are refused) and makes an Android notification channel that plays it. Alerts for that vehicle / tag / zone ring with it even when the app is closed or the phone is locked; with the app open the app plays it itself. The own sound plays on the phone where it was chosen; family members and other phones hear their normal sound.
- Server: `PUT /api/vehicles/{id}/alert-sound`; vehicles, tags and zones return `ringtone`, `ringtone_channel`, `ringtone_name`; tag and zone forms accept them. Needs a new APK / AAB for "My own sound" (older apps keep the built-in sounds and say "Update the app").
- Fix: the bottom sheet (choose a plan, choose a sound…) now always opens at the bottom of the screen, also inside cards and pop-ups.

# December 2026 (part 2 of the new user app): new home, Buy a QR, Activate my QR, My plans, Help

- **New home screen.** Right after login the first thing is two big buttons: **Buy a QR** and **Activate my QR**. Below: an offers slider (prices come from your plans), "Get started in 3 steps" (first QR, add family, set up SOS) until done, SOS with Police 112 / Ambulance 108, "Choose what to protect" with real prices, safety tools, trust points and help (WhatsApp / call / ask). Once something is bought, the top shows "2 of 3 protected", which plan ends soon and what needs attention. The old vehicles list is still there under "Vehicles and tags" (More → Vehicles).
- **Buy a QR (one page for everything).** Car, bike, truck/taxi, tractor, phone, laptop, child, elder, my ID, pet, bag, luggage, keys, doorbell, staff ID: tick what you want, the total adds up in the bar at the bottom. Every item has **View features** (exactly the lines admin ticked) and, when there is more than one plan, a plan chooser. A car only shows car plans. Items with no plan on sale are hidden.
- **Checkout (one payment).** Vehicle number or tag name per item (or tap one of your own), name and mobile filled from the profile, address filled from the last order (Edit to change), coupon / wallet / referral discount, then Pay. Plans start the moment the payment is complete. "Add another …" buys two of the same.
- **Paid screen.** "Paid. You are protected": what is active now, order status, add family, Show my QR, Track my order.
- **Activate my QR.** Scan the sticker or type the 6-digit code, choose what it is for, enter the number, Activate now; then choose a plan and pay on the same screen (or later).
- **My plans.** Everything you protect with days left, Renew now (new days are added after the current plan ends), Choose a plan for items without one.
- **Help.** WhatsApp, call, write to us; ask about a recent order (order number goes with the message); quick answers; my questions.
- The old order links (Order QR on a vehicle or tag page) now open the new Buy a QR page with that item already in it. English and Hindi, light and dark, tested at 320–430 px.
- Admin: nothing new to set. The WhatsApp number is the one set in admin → Enquiries → Website "Chat on WhatsApp" number; "Call us" uses `supportPhone` in `frontend/src/lib/company.js` (or the WhatsApp number when that is empty).

# December 2026 (part 1 of the new user app): plans by vehicle, plan starts at payment, one payment for many items

- **Admin → Vehicle plans → "This plan is for"**: tick Car, Bike, Tractor, Commercial, Other (nothing ticked = every vehicle). A car only shows plans for cars, on the buy page, in checkout and on the distributor's Activate page; the server refuses a plan that is not for that vehicle. Tag plans already belong to one tag type.
- **The plan starts the moment the payment is complete** (it used to start on delivery). The sticker follows by courier; until then the QR is in the app. A plan that is still running is extended, so no paid day is lost. A refund before delivery takes the plan back (and puts an earlier plan back as it was).
- **One payment for several items** (server part of the new "Buy a QR" page): `POST /api/cart/checkout`, `POST /api/cart/verify`, `GET /api/me/cart/{id}`. Each item is still its own QR order (printing, courier, tracking and refunds work as before); the referral discount, a coupon and the wallet are used once, on the most expensive item. Gateway webhooks and the return page finish every order of the cart.
- **Find a sticker to activate** (server part of "Activate my QR"): `GET /api/qr/find?value=` takes the scanned QR, the serial (NS-…) or the 6-digit code. A sticker from a distributor's stock links the customer to that distributor.

# December 2026 (fix): every permission asked at app open

- **"Allow Nek Sathi to protect you"** (was "Call setup") opens at the first app open and again at every app open while any permission is off: notifications, location, location all the time, camera and microphone, full-screen alerts (Android 14+), display over other apps, battery not restricted, auto-start (Xiaomi, Oppo, Vivo, Samsung…). Once everything is on it does not show any more.
- **Allow all**: the system pop-ups come first (location, camera, microphone, notifications in one go), then each settings page opens one after another; switch it on, come back, the next one opens.
- Each row shows On / Off; a row that is on shows "Done" (before, the button still said "Enable"). "Later" closes it for now.
- Android itself never lets an app switch these on by itself, and a person can switch them off in phone settings; that is why the check runs at every app open.
- Settings → "App permissions" opens the same screen. Needs a new APK / AAB.

# December 2026 (fix): whole photos everywhere; open a notification right in the bell

- **Photos are never cut any more.** The SOS photo on the lock-screen alert now fills the space between the text and the buttons and shows the whole picture (it was a thin strip). In the app the SOS photo, the scan photos (vehicle + person who scanned), your own SOS photo and intruder photos show the whole picture; tap any of them to open it full screen.
- **The SOS photo is taken in better quality** (up to 1280 × 960).
- **Bell (notifications):** tap a notification to open it right there: the full message, the photo, the location, and for wrong parking / blocking the reply buttons (I'm coming in N min, Take more time, messages, mark as solved). No need to go to the alert feed page. The panel also stays inside the screen on small phones.
- Needs a new APK / AAB (the lock-screen change is native Android code).

# December 2026 (fix): SOS photo reaches the family; no black photos

- **Why the family saw "Photo not available":** the SOS went out first and the photo was added a moment later. The photo was saved on the SOS, but the alert-feed entries (written when the SOS went out) were never updated, so the feed kept saying "Photo not available" even when the sender's own screen showed the photo.
- **Now (app SOS button):** the ring takes the front photo first (up to 8 seconds), then sends the SOS **together with the photo** in one go. The family's lock-screen alert and alert feed have the photo at once.
- **No proper photo, no automatic SOS:** if the camera is blocked, does not start, or gives only black frames, the SOS is **not** sent by itself. The screen says why ("Photo not taken. SOS not sent yet.") with **Try again**, **Send SOS without photo** and **Cancel**. ("Send SOS without photo" stays so a person in danger is never stuck because of a broken camera.)
- **Black frames are never used as the photo** (SOS photo and the vehicle photo on the QR scan page). The scan page says "The photo came out black…" and keeps the camera open for another try.
- **Server:** a photo added later (volume-button SOS, crash SOS, the phone's own camera) now also updates the feed, and **older SOS alerts show their photo too** after the server update (no new app needed for that part).
- **"SOS sent to 0 contacts" fixed:** it now says how many family members got the alert, e.g. "SOS sent to 2 family members · app alert, SMS". Family members who joined with an invite code had no phone number on their family entry, so they got no SMS / WhatsApp for an SOS; their number is now taken from their account. SMS / WhatsApp are listed only when they really went out.
- Needs the server update **and** a new APK / AAB (the SOS button change is in the app).

# December 2026: new scan alert flow (wrong parking / vehicle blocking) and scan feedback

**Person who scans the QR (web page, no app needed)**
- New top of the page: the vehicle's **number plate** (IND style), make and colour, and the reason (for example "Wrong Parking").
- Wrong parking / blocking form: "Message for the owner" and "Your mobile number" without "(optional)", no grey example text, and the button just says **Alert owner**. The Call buttons are not on this form any more; calling comes after the owner's time is over (see below). Emergency, theft and other reasons work as before.
- **The owner has 2 minutes to reply** (was 15). A red countdown shows "left to reply", with the steps (Alert sent → Waiting for the owner's reply) and the person's own message.
- **Owner is coming in N minutes**: the owner picks 2 / 5 / 10 / 15 / 30 minutes, and a green countdown shows "until arrival" with "Expected by …". If the owner taps **Take more time**, the countdown grows and the page says "The owner asked for 5 more minutes." The voice note now says the owner's minutes (Hindi + English).
- **The owner's messages** show live on the page (and the first 3 also go to the person's WhatsApp if they gave their number).
- **Time over** (no reply in 2 minutes, the owner's time ran out, or the owner tapped "Can't come"): **Alert again** (up to 3 times, at least 1 minute apart; each one starts a new 2-minute reply time and rings the owner and family again) or **Call owner** / Video call. **A valid mobile number is required** for both.
- **Problem solved** button (asks "Is the problem solved?" first). Either side can close the alert and **both sides are told**: the owner and family get a push; the person's page changes at once (and if they left a number and closed the page, WhatsApp brings a **rating link**).
- **Are you satisfied with Nek Sathi?** Yes → 1 to 5 stars → Send. No → "What went wrong?" → Send. Then **Thank you** + **Chat on WhatsApp** (opens your website chat number from admin → Enquiries, with "Hi Nek Sathi" typed).

**Vehicle owner (app)**
- On a wrong parking / blocking alert: **"I'm coming in"** 2 / 5 / 10 / 15 / 30 min → **I'm coming · 10 min**, or **Can't come**. The card shows "Reply in 1:42", then "On the way · 9:12", "Time over", "Alerted 2 times".
- **Need more time?** + 2 / 5 / 10 / 15 / 30 minutes → **Send**.
- **Send a message** to the person who scanned: quick replies (Coming now / Please wait 5 minutes / Not my vehicle) or your own text.
- **Vehicle moved: mark as solved**, and **What happened** (alert received, who replied and when, more time, who marked it solved). The alarm rings again in the open app when the person taps "Alert again".
- **Needs the new APK / AAB** for these owner buttons. Older app versions keep working: their "I'm coming" counts as 10 minutes and "Need more time" as +10.

**Admin**
- New **Scan feedback** page (Support & content menu, with a "new" badge): today's average, ratings today, not satisfied, the 30-day average; filters All / New / 5 stars / 1–2 stars or not satisfied / Not satisfied; each rating shows the reason, number plate, what the owner said, how long it took, who solved it, the comment and the person's number (call / WhatsApp). Admins with Support or Safety rights get a push "New feedback: 4 out of 5 stars".
- New server addresses: `POST /api/incidents/{id}/message`, `POST /api/public/incident/{id}/realert`, `/phone`, `/resolve`, `/feedback`, `GET /api/admin/feedback`, `POST /api/admin/feedback/seen`. `respond` and `extend` now accept `minutes` (older apps send nothing and still work).

# December 2026 (fix): website WhatsApp button

- **WhatsApp buttons now work.** A number saved without the country code (for example `9711123456`) made an invalid WhatsApp link; the 91 is now added by itself. If no website chat number is set, the first WhatsApp alert number (admin → Enquiries → "Where new enquiries are sent") is used. With no number at all, the WhatsApp buttons stay hidden, and the settings card says so.
- **"Just chat on WhatsApp"** is now a clear green button in the menu.
- **Back works like an app:** in the Job or General form, the phone's or browser's Back button (and the new "‹ Back" button) returns to the menu instead of leaving the page; Back again closes the box. "Become a Partner" opens the Partner page from the menu.
- **Résumé upload for job enquiries:** PDF, Word (.doc / .docx) or a photo (JPG / PNG), up to 5 MB (photos are made smaller first). The file is checked by its content, saved with the enquiry, **attached to the alert email**, and can be downloaded on admin → Enquiries ("Download résumé").
- Server: if résumé uploads fail with "too large", nginx's upload limit is too small: add `client_max_body_size 10m;` to the API server block, run `nginx -t`, then `systemctl reload nginx`.

# December 2026 (small update): website enquiries reach you by email and WhatsApp

- **The green WhatsApp button on the website** now opens a short form for **Job / Career** and **General enquiry** (before, it only opened a WhatsApp chat, so those enquiries never reached the admin panel). Job asks which job and how much experience; both ask name, mobile, city, email (optional) and a message. "Become a Partner" opens the Partner page as before, and "Just chat on WhatsApp" is still there.
- **Every sent form is saved** on admin → **Enquiries** (now called "Website enquiries"), with a type filter (Job / General / Contact page), the job details, a WhatsApp reply link, and whether the email and WhatsApp alerts went out.
- **Alerts to the team** for job, general, Contact page and Partner enquiries:
  - **Email** to up to 5 addresses (needs email set up on the server: SMTP settings in `backend/.env`). Replying to the email answers the person directly when they gave an email.
  - **WhatsApp** to up to 3 numbers, through the MSG91 WhatsApp setup already in admin → OTP settings (WhatsApp number + approved template). Each alert is a paid WhatsApp message.
  - **Push** to admins who can open Enquiries.
- **Super Admin → Enquiries → "Where new enquiries are sent"**: set the email addresses, WhatsApp numbers and the website's "Chat on WhatsApp" number, and **Send a test alert**. The Health page shows whether alerts are set up.
- After sending, the visitor can tap **Also send it on WhatsApp**: their WhatsApp opens with the details already typed to your chat number (free).
- Robots: a hidden field catches simple spam bots, and one visitor can send at most 5 enquiries an hour.
- New server address: `POST /api/enquiries` (website form). Nothing changes in the mobile app (no new APK needed for this).

# December 2026 (small update): distributor camera scan

- **Scan the sticker's QR.** On Activate a QR, the "QR serial number" box now has a **Scan** button. Point the camera at the QR on the sticker and the serial fills in by itself. Typing still works, and the 6-digit code printed on the sticker is now accepted too (it is turned into the serial).
- **Sticker check before the form is filled.** After a scan, or after typing and moving to the next box, the screen says at once whether the sticker can be used: "In your stock. Ready to give to the customer.", "This QR is already activated", "This QR is blocked", "This QR is not in your stock" or "QR serial not found". A QR from an online order or an already set-up vehicle is explained instead of filled in.
- **Camera works more reliably** (number plate and sticker):
  - In the Android app, if camera permission was refused earlier, the app now asks Android again instead of the camera staying dead. If it is blocked for good, the scanner says so and has an **Open settings** button.
  - Opening the camera is tried up to three times with simpler settings (some phones refuse the first try, or the camera is busy for a moment after another app).
  - **Light on / Light off** (torch) when the phone allows it, and continuous focus.
  - **Take a photo** is now always offered, not only when the live camera fails.
  - Clear messages for "blocked", "busy" and "no camera".
  - The scanner now opens above the top and bottom menu bars, and its buttons are readable in the light theme.
- The sticker QR is read from the full camera picture, so the QR does not have to fill the screen.
- New server address for the check: `GET /api/dealer/qr/lookup?value=...` (distributor login). The old assign call is unchanged and now also accepts the scanned address or the 6-digit code.
- **New APK needed** for the Android camera-permission fix (`native-android/.../MainActivity.java`).

# December 2026 (small fix): "Expired" shown on a vehicle that was just ordered

- **Home screen.** A vehicle or tag whose QR order is paid but not delivered yet used to show a red "Expired" label. It now shows "Order placed". The plan starts on the day the order is marked Delivered, and from then the label reads "Active" with the days left. The QR was working the whole time; only the word was wrong.
- **Same code in the app and on the sticker.** If a vehicle had an older sticker code saved, the app could show that old number while the newly printed sticker had a new one. The app now shows the code of the newest printed order.
- **Refund before delivery.** When an order is marked refunded before it was delivered, the vehicle or tag goes back to "Set up QR", so the customer can order again.
- **Distributor and admin customer lists** now say "Not started" or "Expired (grace period)" where they used to say "Expired" or show a raw word.
- **Bell.** The red unread number no longer covers the bell.
- **Plan features are now a tick list.** In Plans and Tag plans, "What this plan includes" is a list of boxes to tick instead of a text box. A line that is not in the list can be typed in with "Add your own line". The "1 vehicle / Up to 5 vehicles" line follows the vehicle limit by itself. The ticked lines are only the words a customer reads on the plan card; they do not turn anything on or off in the app. The ready-made lines are kept in `frontend/src/lib/planFeatures.js`.

# December 2026 (third update): policy pages and database backup

## Policy pages

- New pages on the website: **Terms of use** (`/terms`), **Refund and cancellation** (`/refund-policy`) and **Shipping and delivery** (`/shipping-policy`). They are linked from the website footer, from More in the app, at sign-up ("By continuing you agree...") and at checkout ("By paying you agree...").
- The **Privacy policy** now says that delivery details go to the courier partner, how payments are handled, what a distributor can see, and what is kept after an account is deleted.
- The rules written in them: a QR order can be cancelled with a full refund only before the sticker is printed; a damaged, wrong or lost sticker is replaced free; a renewal is not refunded once the plan is extended (a double payment always is); disputes go to the courts at Gurugram, Haryana.
- Company details and the few numbers (days to dispatch, days to deliver, days for a refund) are in one file: `frontend/src/lib/company.js`. **Fill in the registered address, support email, support phone and grievance officer there**; empty lines are not shown.
- These are drafts written to match how the app works. Have a lawyer or your CA read them once before you rely on them.

## Database backup

- `deploy/backup-db.sh` saves the whole database every night, keeps 14 days and can copy the file off the server. Set-up is 4 steps in `deploy/BACKUP.md`.
- **System and tools → Health** has a new "Database backup" line: when it last ran, and red if it failed or stopped.

## Clean-up

- The old server address that returned made-up hospitals and phone numbers now returns an empty list.
- Sample danger zones are added only once, on a new database, and stay removed after an admin deletes them.

# December 2026 (second update): courier partner and tracking, safer admin, customer page, system tools

Everything here is on `main`. Deploy the same way as before (server: pull, restart backend, build frontend; then a new Android build for the app).

## Orders and courier (like an online shop)

1. **Customer pays** for a QR. Admins with the "QR orders" right get a push message and the menu shows a badge.
2. **Print desk** prints the sticker, marks **Printed**, then presses **Book courier pickup**. The courier partner (Shiprocket) picks a courier, returns the tracking number and a label, and comes to collect.
3. **Tracking comes by itself** (webhook, plus a check every 30 minutes). The order moves to Shipped, Out for delivery and Delivered without anyone touching it. Delivered starts the plan.
4. **The customer gets a message at every step** and sees the full "Where is my parcel" list on the order page.
5. Parcels that could not be delivered, are coming back or are lost are flagged under **Parcel needs attention**.

Set-up (once, Super Admin, on the QR orders page, "Courier partner"):

- In Shiprocket: Settings, API, Configure, "Create an API user" (an email different from your Shiprocket login). Add your pickup address there and note its short name.
- Paste the API user email, password and pickup address name. Press **Save and test connection**.
- Copy the webhook address and token shown on the page into Shiprocket's webhook settings.
- With no partner connected, the admin types the courier name and tracking number by hand, as before.

## Admin safety

- Activity log of every change, sign-in history, warnings, and an optional OTP at admin login (Security and activity).
- A new admin, or one whose password was set by someone else, must set their own password first.
- Only the Super Admin can switch an admin off. Sticker sheets open with a short-lived ticket.

## Customer page and support tools

- Tap a name in Users: vehicles, tags, plans, orders, payments, wallet, phones and tickets on one page.
- Correct name, mobile or email. Add or remove plan days with a reason. Add or remove wallet money. Mark a renewal as refunded. Delete an account when the customer asks (Super Admin; a record is kept with the number masked).
- Partner enquiries, Helplines and blackspots, courier details on orders.

## Everyday tools

- One search box on every admin page (mobile, vehicle number, QR serial, tracking number, distributor).
- CSV downloads: users, QR orders, withdrawals, money received day by day.
- Messages to distributors about wallet money, and one low-balance alert a day.
- The customer menu and bottom tabs are hidden inside the admin console.

## System and tools (Super Admin)

- **Health**: database, push, SMS, email, payment gateway, courier, unfinished payments, and whether every wallet matches its entries.
- **App notices**: a maintenance line in the app, pause purchases, and ask old Android versions to update. None of these can stop SOS, scanning or calls.
- **Message to users**: one push message to a group.
- **Coupons**: percent or rupees off, dates, number of uses. One use per customer, not added on top of the referral discount, no effect on distributor commission.
- **TDS** on withdrawals is a setting in "Commission and referral" (0 = off). Ask your CA which rate applies.
- A sub-distributor can be moved to another distributor or made independent; each distributor can have its own limit of sub-distributors.

## New environment variables (all optional)

- `SHIPROCKET_EMAIL`, `SHIPROCKET_PASSWORD`: set the courier API user on the server instead of from the admin panel.
- `API_PUBLIC_URL`: the public address of the API, used to show the courier webhook address.

## Not tested here

- A real Shiprocket booking, label and webhook (no Shiprocket account was available). The flow is tested against a stand-in that returns Shiprocket's documented answers.
- Push messages on a real phone, and the "update the app" screen inside the Android app.
- A real Cashfree or Razorpay payment.

# December 2026: admin console, admin rights, wallet, sub-distributors, referral, Cashfree, intruder share, blog

This covers all eleven points of the change request (Parts A to G) plus admin
rights, sub-distributors and the content section. Backend: 143 offline tests
pass (`tests/test_admin_dashboard.py`, `test_admin_team.py`,
`test_wallet_ledger.py`, `test_wallet.py`, `test_referral.py`,
`test_cashfree.py`, `test_intruder_share.py`, `test_blog_content.py`).
Frontend: `npm run build` passes.

## What changed

| Part | What | Where to find it |
| - | - | - |
| A, B | Distributor assign page (next serial, plate scan, plan boxes) and customer details | Distributor portal: Activate a QR, My customers |
| C | Cashfree next to Razorpay, one active gateway | Admin: QR orders, "Payment gateway" (Super Admin) |
| D | Share an intruder capture on WhatsApp with a private 72-hour link | Admin: Intruder captures, "Share with customer" |
| E | Super admin dashboard with a left menu | Admin: Dashboard |
| F | Distributor wallet, commission, ledger, withdraw requests | Distributor: Wallet. Admin: Distributor wallets, Withdraw requests |
| G | Referral in rupees, customer wallet, tokens removed | Customer: Wallet, Refer and earn. Admin: Referral report |
| New | Admins with selected rights | Admin: Team and rights (Super Admin) |
| New | Sub-distributors under a distributor | Distributor: Sub-distributors |
| New | Blog posts, social links, FAQs | Admin: Blog and social. Website: /blog |
| New | Every percentage and amount in one place | Admin: Commission and referral (Super Admin) |

## Money rules (all changeable in Admin, "Commission and referral")

- Wallet system for distributors ships **OFF**. While it is off, distributors
  activate as before and no commission is paid. Add each distributor's advance
  in *Distributor wallets*, then switch it on.
- Cash activation: the full plan price leaves the distributor's wallet when the
  OTP is verified. Low balance blocks the activation. "Customer pays online"
  does not touch the distributor's wallet.
- Commission: the distributor's own percentage (default 10%) on the full plan
  price, on the first sale, every renewal (switch) and every upgrade.
- Sub-distributor: gets QR stock and wallet balance from their distributor. The
  distributor sets the sub's percentage and keeps the difference.
- Withdraw: only earned commission, minimum Rs 500, paid by the admin (UTR) or
  rejected with a reason (the money goes back). Sub-distributors cannot withdraw.
- Referral: friend gets 10% off their first plan bought online, the referrer
  gets 10% of the plan price in their wallet. Not for distributor activations.
- First recharge minimum Rs 10,000 (a different amount can be set per distributor).

## How to test

1. Log in as the Super Admin. Open **Team and rights**, add an admin with the
   "QR manager" role, log in as that admin: only Car QR and QR orders show, and
   typing `/admin/users` shows "You do not have access".
2. **Distributor wallets**: open a distributor, *Add money* Rs 10,000 with a
   note. Open **Commission and referral** and switch the wallet system ON.
3. Log in as that distributor. **Activate a QR** with Cash: the page shows
   "Wallet after this activation". After the OTP the wallet shows the plan
   debit and a Commission entry. Try a plan above the balance: it is blocked.
4. **Sub-distributors**: add one with 12%, give 5 QR and Rs 2,000. Log in as
   the sub, activate a QR: the sub gets 12%, the distributor gets the rest.
5. **Wallet**, *Withdraw*: ask for the commission. As admin open **Withdraw
   requests**, mark it paid with a UTR, or reject it and see the money return.
6. Referral: create two customer accounts. Apply the first one's code on the
   second, buy a plan: checkout shows "Referral discount", and the first
   account's wallet gets the reward. Change the percentages in settings and
   repeat with new accounts.
7. Cashfree: in QR orders, save Sandbox keys, choose Cashfree as the active
   gateway, buy a plan with a sandbox card. The order is marked paid only
   after the server confirms it with Cashfree. Switch back to Razorpay: it
   works as before.
8. **Intruder captures**: "Share with customer". Send is disabled until the box
   is ticked and the number is valid. Open the link from the message, then
   switch it off from the share log and open it again.
9. **Blog and social**: write a post, save as draft (not on /blog), publish
   (now on /blog). Save an Instagram link and see it in the website footer.

## New environment variables (all optional)

| Name | Meaning |
| - | - |
| `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENV` | Cashfree keys on the server (`sandbox` or `production`). Used first if set; otherwise the keys saved in the admin panel are used. |
| `API_PUBLIC_URL` | Public address of the API (falls back to `PUBLIC_APP_URL`). Used as the Cashfree `notify_url`. |
| `WALLET_DRY_RUN_RECHARGE=1` | Developer machine only: lets a test gateway fill a wallet. Never set it on the live server. |

In the Cashfree dashboard: whitelist `neksathi.in` and set the webhook to
`https://api.neksathi.in/api/payments/cashfree/webhook`.

## Database

No existing field is renamed or removed. New collections: `wallets`,
`wallet_ledger`, `wallet_recharges`, `withdrawals`, `intruder_shares`,
`blog_posts`, `admin_audit`, `user_activity`. New optional fields on `users`
(`admin_role`, `admin_perms`, `source`, `referral_used`), `vendors`
(`parent_vendor_id`, `commission_pct`, `payout`) and orders
(`referral_discount_paise`, `wallet_used_paise`).

On the first start after the update, two safe one-time steps run:
old "Nek Coins" become rupees in each user's wallet (10 coins = Rs 1, one
ledger entry per user), and every customer gets a `source`.

## Not tested here

- A real Cashfree sandbox payment (the tests use mocked Cashfree responses).
- WhatsApp sending through the live provider.
- The Android app build. The published Play Store app keeps working: no API
  field was removed, and `use_tokens` is read as "use my wallet".

---

# What's new in this build — QR commerce (web)

Full frontend + backend. Verified: backend compiles, **frontend production build
succeeds**, and a **39-check in-process end-to-end test passes** (vehicle + tag
order → pay → sticker download → delivered → plan active, admin tag-plan CRUD,
transactions, recharge). Razorpay runs in **dry-run** with no keys, so you can
test the whole journey locally end-to-end, then add keys to go live.

> Reminder: this backend is base + these features. It does NOT include the VPS
> FCM push patch — keep that in mind before deploying to production.

---

## ⭐⭐⭐ Newest additions (auth & OTP)

Verified with a **29-check in-process end-to-end suite (0 failed)** covering all four below.

### 1) Forgot password — email OTP (not a link)
- Login page now has a **“Forgot password?”** link → `/forgot-password`.
- Flow: enter email → **6-digit code** emailed (valid **5 minutes**) → verify → a **new + confirm password** popup → done → log in.
- **Demo mode** (no SMTP configured): the code shows on screen so you can test instantly. **Live** (your SMTP set): it’s emailed. The code is single-use, with a one-time reset ticket after verify.
- Endpoints: `POST /auth/forgot-password`, `POST /auth/forgot-password/verify`, `POST /auth/reset-password`.

### 2) Admin — OTP / SMS gateway: Demo ↔ Live toggle
- New **Admin → OTP / SMS gateway** (`/admin/otp-settings`): a **Demo ↔ Live** switch.
  - **Demo** → OTP shows on screen (no SMS sent) — great for testing.
  - **Live** → enter your **MSG91 Auth Key + OTP Template ID** → real OTP SMS goes to the mobile. Flips instantly, no restart.
- The toggle genuinely controls delivery: in Demo, codes are on-screen **even if keys are present**. The saved auth key is shown masked; leaving it blank keeps it.
- You can set keys via the panel **or** in `.env` (`MSG91_AUTHKEY`, `MSG91_OTP_TEMPLATE_ID`, `MSG91_SMS_SENDER`) — env takes priority. (India: OTP SMS goes via a DLT-registered gateway like MSG91, not directly from Jio/Vi/Airtel.)

### 3) Mobile number is one canonical key (no duplicate accounts)
- Phone numbers are normalised everywhere (`+91`, spaces, leading 0, bare 10-digit all collapse to one key), so **mobile-OTP login always reconnects to the same account** and its data — never a duplicate empty account. Legacy users are back-filled at startup.

### 4) Verify your mobile number (profile) + gating
- **Settings → Phone** now shows a **Verified / Not verified** badge and a **Verify** button → OTP (demo on-screen / live SMS) → verified. A number can be verified on only one account.
- Signing up stays frictionless; a **“Verify your number”** nudge appears on the dashboard, and **verification is required before ordering a QR** (vehicle or tag). Logging in by mobile OTP auto-verifies the number.

---

## ⭐⭐ Latest additions

### Referral & tokens
- **Profile → Refer & earn** (`/referral`): each user gets a **referral code + share link** (WhatsApp / copy / native share).
- A friend who signs up via the link has the code **auto-applied**; or they can **enter a code manually** in Refer & earn (one code per account, only if never referred, not your own).
- When a referred user makes their **first paid plan purchase**: referrer gets **100 tokens**, referred gets **50 tokens** (one-time; not repeated on later buys). A referrer can refer unlimited people and earns 100 per referred buyer.
- **Tokens = discount**: `10 tokens = ₹1`. At checkout (buy QR / recharge) tick **"Use my tokens"** to knock the rupee value straight off the price; tokens are deducted on payment.
- Endpoints: `GET /me/referral`, `POST /me/referral/apply`, `GET /me/tokens`; token discount via `use_tokens` on order/recharge create.

### Yearly plans only
- Monthly is gone — **all plans are yearly**. Admin sets price + validity (e.g. 365 days) + features. Any legacy monthly plan is auto-migrated to yearly on startup.

### Admin — copy delivery address
- In **QR orders**, each order's **SHIP TO** box now has **Copy** (one-click copy of the full address for the delivery partner) + **Print label**.

### New sticker design wired in
- The approved **red/black/white** sticker is now the backend template — admin Download/Print generates it with each order's **unique QR + unique CODE**.

---

## ⭐ Earlier build (the 3 before)

### A) Admin QR download / print (always re-downloadable)
- From **Admin → QR orders** (`/admin/orders`), once an order reaches **Printed**
  (and for every stage after — shipped, out-for-delivery, delivered), a
  **Download** + **Print** button appears for that order's QR sticker.
- The sticker is the approved **red/black Nek Sathi design** with a **fresh,
  scannable QR** and a **unique 6-digit CODE** (stored on the order, shown in the
  table). Same design for vehicles and tags (tag header says "Safety QR Tag").
- **Not one-time** — download or print any number of times, even after delivery.
- Endpoint: `GET /api/admin/orders/{id}/sticker.png`
- Renderer: `backend/sticker.py` + pre-baked `backend/assets/sticker_template.png`
  (no yellow source / no Devanagari font needed at runtime — see "Sticker fonts").

### B) Tag payment flow (exactly like vehicles)
- Tags no longer "just work": a tag now follows the same journey —
  **Add tag → choose plan (by tag type) → delivery address → pay → delivery
  tracking → plan validity → recharge.**
- Page: `/buy-tag/:tagId` — `src/pages/BuyTagQR.jsx`. Entry: every tag card and
  the tag detail page show **"Order QR"** before paying; **"Manage" + plan pill**
  after. A paid tag **cannot be deleted** (same guard as vehicles).
- Orders & tracking reuse the same `/orders` + `/orders/:id` screens.

### C) Admin tag plans (per-type price + facilities)
- Page: `/admin/tag-plans` — `src/pages/AdminTagPlans.jsx` (card on the Admin home).
- Set a **different price, validity and facilities** for **each tag type**
  (Person, School kid, Patient, Staff, Pet, Bag, Luggage, Keys, Phone, Laptop,
  Door, Other). Customers buying a tag see only the plans for that tag's type.
- Sensible defaults are seeded on first run; admin can edit / add / remove.
- Endpoints: `GET /api/tag-plans?tag_type=`, `GET|POST /api/admin/tag-plans`,
  `PUT|DELETE /api/admin/tag-plans/{id}`.

### Sticker fonts (server note)
The template art is baked in, so the server only needs a font for the small
"CODE: ######" text and the tag header. `sticker.py` tries Liberation → DejaVu →
PIL default. On the VPS, install one of them once: `apt-get install -y
fonts-liberation` (or `fonts-dejavu`). To regenerate the template after a design
tweak: `cd backend/assets && python3 bake_template.py`.

---

## 1) Customer "buy QR" journey (NO free QR anymore)
Flow: **Add vehicle → choose plan → delivery address → pay (Razorpay) → order placed → live delivery tracking.**
- Page: `/buy-qr` (or `/buy-qr/:vehicleId`) — `src/pages/BuyQR.jsx`
- Entry points: every vehicle card on the Dashboard now has **"Order QR / Plan"**, plus **My Orders** page.
- On payment success the order starts at **QR generating** and the QR is tied to the vehicle.

## 2) Delivery tracking (Amazon-style)
- Pages: `/orders` (list) + `/orders/:id` (tracker) — `Orders.jsx`, `OrderDetail.jsx`
- Stages: generating → printed → shipped → out for delivery → delivered.
- **On "Delivered" the plan activates** (validity clock starts).

## 3) Plans with validity + recharge
- Admin sets price + **validity (days)** per plan (`/admin/plans`).
- Each QR/vehicle carries its own plan with `expires_at`.
- Status: **active → (expires) → 3-day grace → expired**.
- **Recharge** from the order page → Razorpay → validity extends (auto-renew on paid).

## 4) Admin — orders & delivery & Razorpay
- Page: `/admin/orders` — `AdminOrders.jsx`
- Advance each order through delivery stages (one click).
- **Razorpay settings** here: enter Key ID / Secret / Webhook secret (or keep them in server `.env`). Shows LIVE vs TEST(dry-run) badge.

## 5) Vendor "scan & assign" + OTP (offline)
- Page: `/dealer/assign` — `DealerAssign.jsx` (button on the Dealer dashboard)
- Dealer enters serial + **customer mobile** + vehicle + plan → **OTP to the customer** → verify → QR registered to the **customer's** account + plan activated.
- Dealer can only assign their own stock. In TEST mode the OTP is shown on screen.
- Customer later logs in with that mobile (OTP) to see their plan/QR.

## 6) Admin — per-vendor dashboard
- Page: `/admin/dealers/:id` — `AdminVendorView.jsx` (click a dealer's name)
- Shows QR given / remaining / activated / blocked, customers, active / expired / pending-OTP, and each customer's plan + validity.

---

## New backend (one module: `backend/neksathi_commerce.py`, wired into server.py)
Payments: `GET /payments/config`, `POST /orders/create`, `POST /tag-orders/create`, `POST /orders/verify`, `POST /payments/webhook`
Orders: `GET /me/orders`, `GET /me/orders/{id}`, `GET /me/vehicles/plans`, `GET /me/transactions`
Recharge: `POST /me/recharge/create`, `POST /me/recharge/verify` (vehicle **and** tag)
Tag plans: `GET /tag-plans`, `GET|POST /admin/tag-plans`, `PUT|DELETE /admin/tag-plans/{id}`
Admin: `GET /admin/orders` (vehicles + tags), `POST /admin/orders/{id}/advance`, `GET /admin/orders/{id}/sticker.png`, `GET|POST /admin/integrations/razorpay`, `GET /admin/vendors/{id}/dashboard`
Vendor: `POST /dealer/assign/start`, `POST /dealer/assign/verify`
Models: Plan gained `validity_days`; Tag gained `qr_ordered` + plan fields; orders carry `product_type` (vehicle|tag) + `sticker_code`.

---

## Testing locally (no keys needed)
1. Run backend + frontend (see `LOCAL_RUN.md`).
2. Admin → Plans → create e.g. Basic ₹99 / 30 days.
3. Dashboard → a vehicle → **Order QR / Plan** → pick plan → address → **Pay** (dry-run completes instantly) → **Track my order**.
4. Admin → QR orders → advance to **Printed** → a **Download / Print QR** button appears (re-download any time) → keep advancing to **Delivered** → the plan activates.
5. **Tags:** Admin → Tag plans → check/edit per-type prices. User → Tags → a tag → **Order QR** → pick a plan → address → **Pay** → Track. Admin → QR orders → that tag order shows **Download / Print** from Printed onward. Deliver → tag plan activates; the tag can't be deleted once paid.
6. Vendor flow: Admin → Dealers → add a dealer → Create login. Admin → Car QR → generate a batch (so a serial exists) and mark it sold to that dealer. Log in as the dealer → **Scan & assign** → enter serial + a mobile + plan → the on-screen TEST OTP → verify.
7. Admin → Dealers → click the dealer name → per-vendor dashboard.

## Going live with Razorpay
- Put real keys in `backend/.env` (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, optional `RAZORPAY_WEBHOOK_SECRET`) **or** Admin → QR orders → Razorpay.
- `pip install razorpay` on the server (only needed for live mode).
- Point a Razorpay webhook at `https://<your-api>/api/payments/webhook`.

## Not yet (next)
- Enforcing "expired QR goes silent on scan→call" is a small hook to add when the
  FCM call code is merged (kept out now to avoid clashing with your VPS patch).
- DB indexes / larger pagination polish (scale pass).

### Public tag page: names readable in the light theme
- On the page a finder sees after scanning a tag (`/t/...`), the owner's first name ("You're helping Rakesh") and the guardian's name were written in white, so in the light theme they could not be read. They now use the theme's text colour.
- The "Marked as LOST" chip and the "In case of emergency (ICE)" heading were pale pink on a pale background in the light theme; they are dark red there now. The dark theme looks the same as before.
- Found while making the pictures for the user guide. Checked in the browser at 390 px, light theme.

### Admin: order stages named the same everywhere
- The dashboard box "Orders waiting at each stage" and the orders list on a customer's page still said "QR generating" and "Printed". Nothing is printed for an online order any more (stock stickers are scanned for it), so both now say "New order" and "Stickers ready", the same words as the QR orders page.
- Only the words changed. Checked in the browser on the dashboard and on a customer's page.

### Design: every thing has its own picture (4 Dec)
- New drawings made for the app (`components/ItemArt.jsx`, plain SVG, no image files): car shapes (hatchback, sedan, SUV, MUV, pickup), bike, scooter, truck, tractor, phone, laptop, child, elder, emergency ID, staff ID, pet, bag, luggage, keys, doorbell, tag, the five safety services, and the app's tools and sections (live location, scan, helpline, papers, card, alerts, community, orders, transactions, gift, support, settings, torch, timer, fake call, police, hospital, audio, history, note, blood group). They replace the thin pink line icons in boxes.
- A customer's vehicle is drawn in its own shape and colour: the shape is worked out from the make & model (`lib/vehicleLook.js`: Safari = SUV, WagonR = hatchback, Dzire = sedan, Innova = MUV, Activa = scooter…) and the paint from the colour. Every car in the app's brand and model list has a shape (tested). These are our own drawings of a shape, not pictures of a maker's model. A tag with a photo shows the photo.
- Used on: Home (list, "Protect more", safety tools, the two big tiles, the offer slides), Buy a QR, Checkout, Paid, My plans, Activate, the Vehicles page, the vehicle page, Tags, the tag page, the public tag page, More, the rows of Safety and Family, and the distributor's "Sell to a customer".
- Choosing a kind is now done with picture tiles (`components/ArtPicker.jsx`) instead of a drop-down: tag type on the Tags form and the tag edit form; vehicle type and tag type on the distributor's sell screen. The vehicle type sheet on the Vehicles page had white text that could not be read in the light theme; fixed.
- Home greeting: "Good Night, Name" with capitals, larger and bold, the name marked out.

### Vehicle page rebuilt
- Header in the app's red with the number shown as a number plate, chips for type, model, colour and speed limit, and the vehicle's picture.
- "Enable lost mode" and "Pause this QR" are two equal tiles side by side; a tile turns red while it is on.
- Your QR code, Vehicle details, Alert sound, Where I parked, Note on my sticker, Blood group and Invite family are each one row that opens on a tap; Papers and Live tracking are rows of the same look. Rows show "On" (or the blood group) when something is set.

### Promo codes
- Admin → System and tools → Promo codes (was "Coupons"): quick picks Free, 50%, 20%, 10%; "Make a code for me"; and "One customer can use it: once / any number of times".
- A percent code can now be 100 (free). The purchase then asks for no payment at all: the button says "Get it free" and "Pay with" is hidden. Before, a code was limited to 90% and the customer always paid at least ₹1.
- A percent code (with no upper limit) comes off every item in the cart; before it came off the most expensive item only. A cart counts as one use of the code. Flat and capped codes work as before.
- The "Promo code" box is always shown on the checkout (before, only when a code existed), and is also in the renew sheet of My plans and in the pay step after activating a sticker.
- A free code also works for a customer who has the referral discount (it covers what is left).
- Not changed: the one-tap red "Pay" button on an expired vehicle or tag takes no code; renew from My plans to use one.

### Native screens in the app's look (needs a new app build; not seen on a phone)
- The full-screen SOS alert has the app logo and name, an "SOS ALERT" pill, the app's red fading to dark, a rounded frame for the photo and rounded buttons with an icon each: Call Police (blue), Call Ambulance (red), See location (green), Mute and Mark resolved.
- The incoming call and the set-up screens use the same rounded buttons.

### Hindi on the scan page
- Every line on the scan page that speaks of the owner now says "सर" instead of "मालिक" (49 lines: "सर को कॉल करें", "सर का नंबर निजी रहता है", "सर 5 मिनट में आ रहे हैं" and so on). Three lines inside the app that speak to the owner themself still say "मालिक" (the Home trust line, "मालिक: {name}" on a shared vehicle, and one line on the guest sign-in screen).

### Home banners managed by the admin (4 Dec)
- Admin → System and tools → **Home banners** (Super Admin). Add a wide picture (best 1280 × 720, JPEG or PNG; a big camera picture is made smaller before it is sent), write what it says, choose where a tap goes (a page of the app, a web address that starts with https://, or nothing), optional first and last day, switch it on or off, move it up or down, delete it. Up to 12 banners.
- The pictures slide on the app's Home screen, under "Buy a QR" and "Activate my QR". The admin's banners come first, in the admin's order. A change is seen the next time a customer opens the app; no new app build is needed for a new banner.
- One switch: "After my banners, also show the app's own slides" (the QR price, the safety pack, Activate a sticker, Refer and earn). On by default. When no banner is live the app always shows its own slides, so Home is never empty.
- The phone keeps the last list and the pictures it has seen, so Home does not wait for the network. A banner whose picture cannot be loaded is left out.
- Fixed on the way: on a cold start the slider could open on the third slide instead of the first (the browser kept the earlier slide in view when more slides arrived).
- API: `GET /public/home-banners`, `GET /public/home-banners/{id}/image` (no login); `GET/POST /admin/home-banners`, `PUT/DELETE /admin/home-banners/{id}`, `POST /admin/home-banners/order`, `PUT /admin/home-banners/settings` (Super Admin). Changes are named in the admin activity log, without the picture.
- Needs the new app build once (older app versions do not know about banners).

### A customer can add a photo of their vehicle
- Vehicle page: a small camera button on the picture in the header, and "Photo of this vehicle" under Vehicle details (Add / Change / Remove). The photo is made small on the phone (480 pixels wide, usually under 60 KB) and saved at once.
- The photo is shown in place of the drawing on Home, My plans, the Vehicles page and the vehicle page, and to family members the vehicle is shared with. It is also used on the owner's own "lost" poster.
- **A person who scans the QR does not get the photo**: the public scan answer no longer carries it (it carried the field before, though no screen could set it).
- API: new `PUT /vehicles/{id}/photo` (`{"photo_base64": "data:image/jpeg;base64,..."}`, empty removes). Only JPEG, PNG or WebP, at most 400,000 characters; the same rule now applies to `photo_base64` on `POST/PUT /vehicles`.

Tests for these two: 13 new backend tests (`tests/test_home_banners.py`, `tests/test_vehicle_photo.py`), 5 frontend tests (`lib/homeBanners.test.js`), and two browser journeys on the real backend (banners: 40 checks, vehicle photo: 26 checks) at 390 px light and 360 px dark. Not tried inside the Android app: choosing a picture there uses the same file chooser the tag photo already uses.

### Nearby Hospitals / Police Stations: "Could not fetch" on 4 Dec, and what was changed
- **What happened:** the list comes from free public OpenStreetMap servers. On 4 Dec both servers the app's server asked were failing at the same time: `overpass.private.coffee` sent an error page ("runtime error: open64 ... osm3s_osm_base"), and `maps.vk.com` answered some requests and gave "504 Gateway Time-out" or nothing to others. Checked from a browser in India the same morning. Nothing was wrong on our server or in the app.
- **A third server** is asked now, first: `ovp.dresel.systems` (its Asia map; free, no key). The same morning it answered every test in 0.4 to 2 seconds (Delhi, Mumbai, Gurugram, a village). It is asked only for places in and around India; elsewhere the other two are asked.
- **A server that has just failed is asked last for 5 minutes**, so a search does not wait for a dead server each time.
- **One question now covers a wide circle and is kept for a month** (was: the asked circle, for a week). The server asks for 6 km more than the app wants and keeps every place found. Anyone standing inside that circle is answered from it, measured from where they stand, with no outside server at all. So a city needs the outside servers a few times a month, not on every search, and a search near a place seen before keeps working while the outside servers are down.
- The list is exact now: before, the first 200 places the map server happened to list were read; now up to 5,000 are read and the nearest are picked.
- Shorter waits: a server gets 3 seconds before the next is asked too, and 10 seconds at most.
- **Admin → System and tools → Health** has a new line, "Nearby police stations and hospitals": which server answered last, or, when none did, what each one said. No command line is needed to see why a search failed.
- Server only: `backend/app/routers/safety.py`, `routers/admin/system.py`, `startup.py` (an index). No app update is needed. Answers kept the old way are asked again once and are still used if no server answers.
- Tests: `tests/test_nearby_police.py` now has 26 tests (7 new, 5 changed for the new rules). The browser journey has 27 checks, with stand-in servers that fail the way the real ones did on 4 Dec, at 390 px light and 360 px dark. The real new server was tried from a browser in India, not from the live server: the first search after deploy is the proof, and the Health line shows the result.

### SOS photo and video can be opened where people look (4 Dec)
- **What was wrong:** the photo and the clips were kept, but most lists had no way to open them. The admin Alerts table showed "SOS" and "SOS VIDEO" rows with nothing to press, and the admin had no way at all to see an SOS photo. In the customer app an "SOS video" row on the Alerts page could not be played, and the sender's own SOS history showed the clips but not the photo.
- **Admin → Alerts:** a new column "Photo / video". An SOS row opens the photo and the clips sent with that SOS; an "SOS VIDEO" row plays its recording. Super Admin only, and every opening is written to the activity log (`sos_photo.view`, `sos_video.view`); other admins see what there is, not the media. An SOS is now listed once (it was listed once for the sender and again for every family member told), with the sender's name in the first column.
- **Admin → Dashboard → SOS users:** each SOS has "View photo" next to its clips.
- **Customer → Alerts:** an SOS row says what it holds before it is opened ("photo, 2 videos"); "View details" shows the photo and plays the clips. An "SOS video" row has a play button. A family member who was told sees the same on their row, also hours after the SOS was closed.
- **Customer → Safety → Recent SOS activity:** "View photo" on each SOS that has one, next to the clips.
- **My Story:** a recording now plays from memory (a long `data:` address does not play on every phone).
- Rule kept: an admin opens only recordings that were sent with an SOS. An older personal recording is opened only by its owner.
- Lists never carry a photo or a recording; the SOS lists (customer history, admin list, My Story) no longer read the photos from the database just to say whether one exists.
- API: `GET /admin/sos-events/{id}/photo` (Super Admin); `videos`, `video_id`, `video_camera`, `video_ms` on `/alerts`; `user_name`, `sos_id`, `has_photo`, `videos`, `video_id` on SOS rows of `/admin/alerts`. New "SOS video" feed rows keep which recording they are about; older rows are matched by person and moment (`services/sosmedia.py`).
- Tests: 5 backend tests (`tests/test_sos_media.py`); a browser journey of 36 checks with a stand-in camera (SOS with a photo, a crash SOS with two clips, then every screen above) at 390 px light, 360 px dark and 1366 px.

### Print job: Doorbell, and "+ Add a new kind" inside the list (4 Dec)
- Admin → QR stickers → New print job → Kind: **Doorbell** is a built-in tag kind ("Doorbell Safety QR" on the sticker; a doorbell tag ordered in the app says the same).
- The last entry of the Kind list, right after "Other", is **"+ Add a new kind…"**. Choosing it opens the line where an admin types a kind of their own (Aeroplane, Helmet ...). The round "+" button next to the list is still there and does the same.
- A kind an admin had added by hand that is now built-in is listed once.

### One sign-in at a time (4 Dec)
- A customer or distributor account is signed in on **one phone (or browser) at a time**. Signing in on a second phone signs the first one out: its next press takes it to the sign-in screen with a note, "You were signed out on this phone. Your account was signed in on another phone ..." (English and Hindi). Signing in again on the first phone takes the account back and signs the other one out.
- Works for every way of signing in (mobile OTP, password, new account). Opening the app again is not a new sign-in.
- **Admin accounts are not held to this**, so the panel on a computer and the app on a phone can be used together.
- Phones that were already signed in before this update stay signed in until the account signs in somewhere again.
- Calls and alerts go only to the phone that is signed in now: when it registers for push, the earlier phone's registration is dropped. A phone's push registration also leaves any other account that used that phone before.
- A page that needs no account (scanning a QR) is not interrupted on a phone that holds an old sign-in.
- How: every sign-in gets a session id, kept on the account (`session_id`) and in the token (`sid`). A token of an earlier sign-in gets 401 with `code: "signed_in_elsewhere"` (`detail` stays a plain line for older app versions). `SINGLE_LOGIN=0` in `backend/.env` switches the rule off without a new build.
- Older app versions: they are refused the same way, but say why only after the app is opened again; the new app build shows the note at once.
- Tests: 9 backend tests (`tests/test_one_login.py`), 3 frontend tests (`lib/api.test.js`), a browser journey of 23 checks (two phones, sign-in by OTP on the screen, the note, Hindi, a scan page with an old sign-in, a distributor, an admin) at 390 px light and 360 px dark.

### Activating stickers: one way for every sticker, and "Pending approval" for the admin (4 Dec)
- **What was wrong (the customer's picture):** a sticker from a distributor's box opened the old "Activate your QR" form (vehicle number, brand, model, colour). That form sets a sticker up at once, which a distributor's sticker does not allow, so the customer got the red line "This sticker is activated after approval. Update the Nek Sathi app and send it for approval." and could go no further. It happened on the website when the customer was signed in, and in app builds older than 2 Dec.
- **Now:** that old form is never shown for a vehicle or tag sticker from stock. The link on the sticker opens **Activate my QR** with the sticker already found, in the app and on the website (not signed in: "Log in to activate", then the same page). The customer scans the other sticker, says what it is for, picks the plan and taps **Send for approval**.
- **Every stock sticker is activated after a yes:**
  - from a **distributor's box**: that distributor accepts (the plan price leaves their wallet), as before;
  - **straight from Nek Sathi** (company stock): the request now goes to the **admin**. Before, such a sticker was set up at once and the customer paid in the app.
  - Not changed: a digital card and a sticker made for an organisation's members are set up at once.
- **Admin → QR stickers → "Pending approval"** (was "Waiting for approval") has two columns: **Direct users** (stickers straight from Nek Sathi: the admin accepts or rejects) and **From distributors** (the distributor's requests, with the distributor's name; the admin can still answer for them). Each column shows how many wait. The filter (Waiting / Accepted / Rejected / All) works on both.
- **Accepting a direct request asks how the plan is paid:** "Already paid to Nek Sathi" (cash, UPI or bank: the plan starts now) or "The customer pays in the app" (the stickers are set up now; the plan starts when the customer pays). Nothing is chosen by default. "Accepted" shows which one was chosen and who accepted.
- **The customer after an approval with "pays in the app":** a message "Your QR is approved", a green card on Home and on Activate my QR with **Pay ₹…**; after the payment, "All set. You are protected". For a Nek Sathi sticker the plan list shows the price; for a shop's sticker it does not (the shop's price is its own).
- **The admin is told:** a push message to the Super Admin and admins with the "QR stickers" right, a number on the "QR stickers" menu (direct requests waiting) and a notice on the Dashboard ("Pending approval: 4 waiting · Direct users: 3 · From distributors: 1") that opens the tab.
- "Find a sticker" tells who accepted a direct request and how the plan is paid. The activity log names the vehicle for every accept and reject.
- Old stock that kept only the distributor's name (no id) is treated as that distributor's stock.
- Cash plans accepted here are **not** added to the "Received online" numbers; they are listed under Pending approval → Accepted and in the activity log.
- API (older apps keep working): `POST /me/activations` now also takes company-stock stickers; `GET /qr/find` says `needs_approval: true` for them and adds `source` ("distributor" | "direct" | null); `GET /public/claim/{serial}` adds `needs_approval`; `POST /qr/claim` refuses every stock vehicle or tag sticker (409) and still sets up cards and organisation tags. `GET /admin/qr/activations` adds `source=direct|distributor`, `pending_direct`, `pending_distributor`, and `source`, `plan_paid` on each row. `POST /admin/qr/activations/{id}/accept` takes `paid: true|false` for a direct request (422 without it). `GET /me/activations` adds `source`, `needs_payment` and, for a direct request, `plan_price_paise`. `GET /admin/inbox/summary` adds `approvals_direct`, `approvals_distributor`.
- App versions: builds from 3 Dec on send company stickers for approval without an update. Older builds are told to update. The website needs only the server update.
- Tests: `tests/test_sticker_activation.py` has 6 new tests (direct request, paid and pay-in-app, reject and cancel, a failed accept leaves nothing half done, a box given to a distributor while a request waits, old name-only stock, menu counts). A browser journey of 56 checks at 390 px light (admin 1366 px) and 360 px dark (admin on the phone too), with the case from the customer's picture.

### My papers: the date is read from the photo, reminders from 10 days before (4 Dec)
- **Any paper can be added.** "Other" is now always offered under the list (a paper with a name of the customer's own: road tax, permit of another state ...), next to insurance, PUC, RC and licence. Up to 60 papers.
- **The app reads the end date from the photo.** When a photo is added, the date printed on the paper ("Valid upto 12/03/2027", "From ... To 04-Mar-2027", "Expiry Date ...") is read on the phone and put in the date box with "Date read from the photo: ... Please check it." A date the customer typed is not changed: the photo's date is offered with "Use this date". If no date can be read, the customer is asked to type it. It uses the reader already in the app for number plates (`public/ocr`): no key, no cost, nothing leaves the phone, the app does not grow.
- **Reminders for every paper: 10, 7, 5, 4, 3, 2 and 1 day before the end date, on the day, and once after it** (was 30, 7 and 1 day). The message names the paper, the vehicle and the date: "Pollution certificate (PUC) (HR26DK8337) ends on 12 Mar 2027, in 10 days."
- **Settings → Notifications → "Paper reminders"**: one switch for all papers. Each paper still has its own "Remind me" switch.
- Files: `backend/app/routers/documents.py` (`REMIND_DAYS`), `schemas/auth.py` (`notify_prefs.doc_reminders`), `frontend/src/lib/paperDate.js`, `lib/readPaper.js`, `pages/Documents.jsx`, `pages/Settings.jsx`.
- Tests: 2 new backend tests (the nine reminders day by day; the switch), 3 frontend tests for finding the date, a browser journey of 16 checks with photos of a PUC, an insurance policy and a paper with no date, at 390 px light and 360 px dark. Reading was tried on clean test photos, not on real phone photos of real papers.

### Notification settings: every message in one list, with a tick for the app and for WhatsApp (4 Dec)
- **Admin → System → Notification settings** (Super Admin). Every message Nek Sathi sends is listed in five groups (24 kinds): Payments and plans, Account, Distributors, Admins, Safety. Each has a tick for **App** and a tick for **WhatsApp**. A tick is saved at once and works within 20 seconds.
- **New messages:**
  - **Payment received** (customer): after every payment in the app, "We received ₹599 for Car 1 year (HR26DK8337). Your plan is active till 4 Dec 2027." English or Hindi, by the customer's language.
  - **A customer of theirs activated or paid** (distributor): after a sale of theirs, an accepted request, or an online payment by one of their customers.
  - **Welcome to a new user** (customer) and **A new user joined** (admins).
  - **A customer paid** (admins).
- **Messages that were already sent** (SOS, scan alerts, plan ending, papers, orders, wallet, approvals, enquiries ...) now follow the same ticks. Messages about someone in danger (SOS, scan alerts, phone theft) cannot be switched off in the app; their WhatsApp copy can.
- **WhatsApp gateway on the same page:** MSG91 auth key, WhatsApp Business number, template name, namespace, language; a "Send a test message" button; the last WhatsApp messages with their result (the number is hidden but for 4 digits). Until the gateway is filled, WhatsApp messages are listed as "Not sent (gateway not set)" and app notifications work as before.
- The WhatsApp template must be approved in MSG91 as a text template whose body is one variable `{{1}}`; the whole message goes into it.
- A customer who switched WhatsApp off in their own Settings gets none of the new WhatsApp messages.
- **Admin menu → QR & sales → Promo codes**: a direct link to System and tools → Promo codes.
- How: `services/notify_rules.py` (the list, the ticks, the new messages); `fcm.send_push` and `notify.notify_whatsapp` ask it before sending; API `GET/PUT /admin/notify-rules`, `PUT /admin/notify-rules/whatsapp`, `POST /admin/notify-rules/test`, `GET /admin/notify-rules/log`.
- Tests: 9 backend tests (`tests/test_notify_rules.py`), a browser journey of 16 checks at 1366 px light and 360 px dark. No real WhatsApp message was sent: the test server has no gateway.

### SOS video reaches the family's alerts; crash detection catches a fall every time (4 Dec)
- **SOS video in the alert feed (the bell) of the family:** every clip recorded with an SOS is now a row with a play button in the feed of each family member who was told about that SOS. Before, only the sender and the admin had such rows; the family saw the clips only inside the SOS row. Nobody outside the family gets a row.
- **Notifications for the video:** with the first clip of an SOS the family gets "Video from <name>'s crash/SOS. Tap to watch" (it now opens the alert feed, where the video plays), and the sender gets "Your SOS video is saved. Your family can watch it now."
- **Crash detection was "sometimes at once, sometimes not".** Cause: it waited for one reading of 3G. A hit lasts a few thousandths of a second and the phone reports about 60 readings a second, so the peak was often missed. Now any one of three signs raises the countdown: a 3G reading; a fall (almost weightless for 0.09 s or more) followed by a landing of 1.7G within 1.5 s; a change of 2.2G between two readings. Walking and a normal ride raise nothing (`frontend/src/lib/crash.js`, 6 tests).
- **The SOS no longer waits for GPS.** The place is looked for from the moment of the crash, during the countdown. When the SOS is sent it waits at most 1.5 s for it (was up to 6 s); if the place comes later it is added to that SOS (`POST /me/sos-events/{id}/location`, only the sender, only when the SOS has no place).
- Not changed: the 20-second countdown with "I'm OK" before a crash SOS is sent, and that detection works while the app is open.
- Tests: backend 427 pass (family feed rows, the three messages, adding the place); crash detector 6 frontend tests; the crash video journey (26) and the SOS media journey (36) pass. The detector was tested with made-up sensor readings, not by dropping a real phone.

### Fingerprint or face lock for the app (4 Dec)
- **Settings → App → "Fingerprint or face lock"** (Android app only). With it on, Nek Sathi opens with the phone's own fingerprint or face unlock; the phone's PIN or pattern is the fallback. The cover "Nek Sathi is locked" shows when the app is opened with a saved sign-in and again after the app was away for a minute or more.
- Once, after a sign-in on a phone that has a fingerprint or face set, a card offers "Open Nek Sathi with your fingerprint?".
- "Sign in another way (OTP or password)" on the cover signs this phone out and opens the sign-in screen, so nobody is shut out by a finger that will not read.
- Switching the lock on or off asks for the fingerprint first. A phone with no fingerprint or face set is told to add one in the phone's settings.
- Never covered: a scanned QR page, a live link, the sign-in screens, the crash countdown and an incoming call.
- The fingerprint or face never reaches the app or the server: Android only answers yes or no. Face unlock is offered by Android only on phones where it is safe enough; other phones use the fingerprint.
- The choice is kept on the phone, not on the account. The website has no lock.
- Android: `NekNativePlugin.biometricStatus` / `biometricCheck` (androidx.biometric 1.1.0, added to `app/build.gradle` by `scripts/apply-native.cjs`), permission `USE_BIOMETRIC`. Web: `lib/appLock.js`, `components/AppLock.jsx`, `pages/Settings.jsx`.
- Tests: 4 frontend tests; a browser journey of 20 checks at 390 px light and 360 px dark with a stand-in for the phone's fingerprint. **The Android code was not compiled or run here** (no Android build tools on this machine): the first build on Windows is the real check.

### Home page slider: its own menu, pictures for phone, tablet and computer, 3 MB limit (4 Dec)
- **Admin menu → "Home page slider"** (Super Admin): add, change, reorder, switch off or delete the slides on the app's Home screen. The same list stays under System and tools → Home banners.
- **Up to 40 slides** (was 12). The app's own four slides ("Bought from a shop or a distributor?" and the others) are switched off with the tick "After my banners, also show the app's own slides".
- **Each slide has a picture for phones and may have its own picture for tablets and for computers**, each in its own shape: phone 1280 × 720, tablet 1600 × 600, computer 1920 × 600. A screen without its own picture shows the phone picture cut to its shape. On a tablet or computer the slider is wider than the column when a slide has such a picture.
- **A picture file over 3 MB is not taken**: the page says "this file is 3.8 MB. A picture can be 3 MB at most. Compress it and choose it again." The server refuses it too. A picture wider than its screen needs is made lighter in the browser before sending, so slides open fast on phones.
- A picture that is too narrow for its screen or taller than wide is refused at once, with the best size.
- API: `PUT` / `DELETE /admin/home-banners/{id}/picture/{tablet|desktop}`; `GET /public/home-banners/{id}/image?size=tablet|desktop`; `image_tablet`, `image_desktop` on `/public/home-banners`; `tablet`, `desktop`, `max_bytes`, `sizes` on the admin list. Older apps read only `image` and keep working.
- Tests: 2 new backend tests, 1 frontend test; the banner journey now has 56 checks (three pictures, the 3 MB rule, Home at 390, 820 and 1366 px) at 390 px light and 360 px dark.

### Phone theft protection: both cameras, a live trail, and a siren that lasts until the family stops it (9 Dec)
- **Both cameras on every capture.** A theft capture (too many wrong unlocks, or a SIM pulled out) now takes a photo from the **front camera and then the back camera**, one after the other, with the location. The owner, the family and the admin see both photos; older app builds that send only the front photo keep working.
- **A live trail while the phone screams.** When a lost phone's siren is sounding, the phone now sends its **location every 30 seconds** and a **fresh both-cameras photo every 5 minutes**, so the family sees the phone moving on the map and new pictures of whoever has it — not just one old point. A new foreground service `TheftTrackService` does this and stops the moment the siren is stopped (safety cap 30 minutes).
- **The siren lasts until the family stops it.** A theft / lost-phone siren used to auto-stop after 3 minutes like a family SOS; it now rings until the family taps "Mark safe" / "Unlock" (or the phone's own "Stop siren"), with a 30-minute backstop only in case a "stop" push is lost.
- **The phone sounds its own siren on a confirmed intruder.** When the wrong-unlock limit is reached, the thief's phone itself now sounds the siren and starts the live trail (the SIM-removed case already did this). A per-device switch **"Sound the phone's siren on an intruder"** (on by default, in the device's settings) lets the owner keep the old silent-capture behaviour instead.
- API: `IntruderIn.photo_back_base64`; `has_photo_back` on the intruder list / event; `GET /devices/{id}/intruder-events/{id}/photo-back` and `GET /admin/intruder-events/{id}/photo-back`; `photo_back_base64` on `/public/intruder/{token}`; `siren_on_intruder` on the device (create / update / list). All backward compatible.
- Native: `IntruderCaptureService` rewritten to capture both facings; new `TheftTrackService` (manifest service, `location|dataSync`); `CallMessagingService` starts the trail and uses the longer device-siren cap. The live trail reuses the existing `device_siren` / `device_siren_stop` pushes and `/devices/{id}/ping`, not a parallel command scheme.
- Tests: 3 new live theft tests + 4 new mongomock tests (both cameras stored and shown, front-only stays compatible, the siren switch, the trail capture never re-triggers the siren); 433 backend tests pass, 101 frontend tests pass. **The Android code was not compiled or run here** (no Android build tools on this machine) — the first build on Windows is the real check, as with the other native work.

### iOS app: Capacitor iOS setup, Face ID lock and cross-platform push (13 Dec)
- **iOS v1 groundwork** so the app can go on the Apple App Store. The whole web app already runs cross-platform; this adds the iOS native pieces and a Mac build + submission guide (`frontend/native-ios/README.md`).
- **Face ID / Touch ID app lock on iOS:** the custom `NekNative` plugin now has a Swift side (`native-ios/App/NekNativePlugin.swift`) implementing `biometricStatus` / `biometricCheck` with Apple's LocalAuthentication (passcode fallback, same contract as Android).
- **Push works on both platforms:** `AppDelegate.swift` wires Firebase Cloud Messaging on iOS and `push.js` now sends the right platform and, on iOS, the Firebase FCM token (not the raw APNs token). The backend stores all FCM tokens together, so no backend change was needed.
- **`scripts/apply-ios.cjs`** (the iOS twin of `apply-native.cjs`): after `npx cap add ios`, it copies the Swift files in and sets the `Info.plist` usage strings (camera, location, Face ID, motion) + the remote-notification background mode.
- **What iOS cannot do** (Apple's rules), and is therefore Android-only: theft protection (wrong-unlock capture, SIM-change, Device Admin), background both-camera capture, the siren-until-family-stops, and the full-screen call overlay. Every one of these is already guarded in the JS, so on iPhone they simply stay off — nothing crashes.
- Secrets stay out: `GoogleService-Info.plist` and the generated `ios/` + `android/` projects are now git-ignored.
- Verified here: web build compiles, 303-file undefined-name scan clean, app-lock tests pass. **The Swift/Xcode code was not compiled here** (no Mac) — the first Xcode build on the Mac is the real check, as with the Android native work.

### Email notifications: a third channel for every alert (15 Dec)
First phase of the big safety requirement list: **email alongside App and WhatsApp**, so SOS, crash, theft, overspeed, payments, plan/paper reminders and more can also arrive by email.
- Reuses the existing SMTP service (`email.py`) and the existing email-**verification** flow. An email is sent **only** to a recipient whose email is verified and who keeps email on in their Settings — never to an unverified address.
- Admin → **Notification settings** now has an **Email** column next to App and WhatsApp; the admin ticks email per event (`nr-email-<key>`). Sensible defaults on: payments, plan/paper reminders, welcome, SOS, QR scan alerts, theft, overspeed, enquiries; off for high-frequency internal/dealer pings.
- Wired once, centrally: every push that goes through `send_push` now also sends its email copy (via `notify_rules.email_for_push`) when the event's Email is ticked — so it covers all current and future events without touching each screen.
- Skipped cleanly when no SMTP is configured (nothing breaks on a server without mail set up).
- Fixed a latent bug in the notification-settings save: toggling one channel no longer resets the others to their defaults (per-field merge).
- Tests: 7 new (`test_email_channel.py`) — defaults, verified-only delivery, opt-out/suspended/unverified skipped, admin-untick skip, no-SMTP skip, unknown-event skip, one-toggle-keeps-others. 440 backend + web build + 303-file scan all pass.

A full status map of the client's requirement list (what's already built vs new) and the phase plan is in the project doc **"Nek Sathi — Safety features roadmap & status"**.

### SOS & crash: "I'm coming", a clear status, and false-alarm (15 Dec)
Phase 2 of the safety list. An SOS (manual, crash or volume-button) now has a clear lifecycle everyone can see and act on:
- **"I'm coming":** a family member taps it on the SOS in their alert feed. They're recorded as a responder, the SOS moves to **"Help is on the way"**, and the person in trouble + the rest of the circle are told who is coming — so the family doesn't all rush or duplicate, and the first responder is visible to the others.
- **Status everywhere:** pending → help_coming → safe / resolved / false_alarm, shown with who is on the way. "I'm safe" (owner) now also sets the status to safe.
- **False alarm:** the owner can mark their own SOS a false alarm — it silences the family sirens and tells the circle "false alarm, I'm OK" (so an accidental SOS is cleanly closed).
- **Resolved:** the owner or a responding family member can mark it resolved (help done), which also silences the sirens.
- API (all auth-guarded): `POST /me/sos-events/{id}/respond` (family "I'm coming"), `/resolve`, `/false-alarm`, and `GET /me/sos-events/{id}/status` (owner or circle reads status + responders). `SOSEventOut` now carries `status`, `responders` and `responder_count`; old events fall back sensibly (acknowledged → safe).
- UI: a new **SosResponder** control inside each SOS in the alert feed shows the status + who's coming and the right buttons (I'm coming / I'm safe / False alarm / Resolved).
- Also fixed: the notification-settings save no longer resets other channels when one is toggled (carried over from the email phase).
- Tests: 11 new (`test_sos_status.py`) — responder, idempotency, owner/outsider guards, ack→safe, false-alarm owner-only, resolve by family, status read + permissions, old-event fallback. 451 backend + 101 web tests + build + scan all pass; the 4 new routes verified live.

### Intruder/SOS photos: no more black frames, and a photo even on a locked SOS (16 Dec)
Native camera improvements (needs a new app build to take effect):
- **"Retake if black":** the capture now measures each frame's brightness, keeps the brightest, and keeps trying for a non-black frame (a longer window for the BACK camera, which is the one that came out black) before sending — so an unexposed/black frame is replaced by the best one the camera managed. (It cannot brighten a lens that is physically against a dark surface — e.g. a phone lying on its back — but it fixes the "shot taken the instant the camera opened" black frames.)
- **SOS photo on a locked screen:** a volume-button SOS used to skip the photo when the phone was locked ("Photo not available"). It now attempts the capture the same way the theft capture does — which works on a locked screen once "Display over other apps" is granted — so a quick SOS also gets the front photo.
- Applies to the front + back intruder capture and the SOS selfie.
