# Whole-app test with a real server (no database to install)

These scripts run the real backend on an in-memory database and drive the real
app in a phone-size browser. Nothing touches the live server or live data.

```
pip install mongomock-motor        # once
cd frontend && npm run build       # the app to test
npm i -D playwright                # once, where you run the scripts

python tools/e2e/run_backend.py    # terminal 1: backend on 127.0.0.1:8765 (test mode: OTP shown, payments dry-run)
node tools/e2e/journey.cjs         # terminal 2: login, buy, family, timer, SOS, scan alert, admin stock and pack
node tools/e2e/journey2.cjs        #   activate a sticker, distributor sale, reset password, EVERY GET endpoint
node tools/e2e/crawl.cjs           #   every screen for public, customer, admin, distributor (add "customer hi dark" for Hindi + dark)
node tools/e2e/ui.cjs 9811100050   #   the main journey by hand: OTP login -> Buy a QR -> pay -> scan -> emergency alert -> owner's Alerts
```

Each script prints only what is wrong ("JOURNEY bad: 0", "NO ISSUES"). `GET …/sticker.png` answering 409 right after a
purchase is expected (the sticker picture shows after the order is printed). Start the backend again before a new run: the data is in memory.
