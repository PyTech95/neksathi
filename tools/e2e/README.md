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
node tools/e2e/ui2.cjs             #   reset password, My papers, Activate my QR, timer, fake call, lost mode, scan languages
node tools/e2e/access.cjs          #   nobody reads or changes what is not theirs (customer / distributor / no login)
node tools/e2e/crawl.cjs public,customer,admin,dealer hi dark 320   # every screen in Hindi, dark, smallest phone
node tools/e2e/responsive.cjs      #   every screen (website + app + admin + distributor) on 22 device sizes: fold 280 … desktop 1920
node tools/e2e/responsive.cjs customer,public,dealer hi dark   # the same in Hindi + dark
node tools/e2e/fuzz.cjs            #   LAST: every write endpoint with schema-built data (it spoils the test data; restart the backend after it)
node tools/e2e/getsweep.cjs        #   every GET again on that data
```

Each script prints only what is wrong ("JOURNEY bad: 0", "NO ISSUES"). `GET …/sticker.png` answering 409 right after a
purchase is expected (the sticker picture shows after the order is printed). Start the backend again before a new run: the data is in memory.
