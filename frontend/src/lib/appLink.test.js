import { appPathFromUrl, claimFromReferrer, openAppUrl, playUrl, PLAY_URL } from "./appLink";

const setUA = (v) => Object.defineProperty(window.navigator, "userAgent", { value: v, configurable: true });

describe("links into the app", () => {
  test("an Android phone gets one link: the app, or the Play Store with the sticker", () => {
    setUA("Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/126 Mobile");
    const url = openAppUrl("/claim/NS-2612-000001", "claim=NS-2612-000001");
    expect(url.startsWith("intent://open/claim/NS-2612-000001#Intent;scheme=neksathi;package=com.neksathi.app;")).toBe(true);
    expect(url).toContain(encodeURIComponent(`${PLAY_URL}&referrer=${encodeURIComponent("claim=NS-2612-000001")}`));
    expect(url.endsWith(";end")).toBe(true);
  });

  test("a page inside another app gets the plain Play Store link", () => {
    setUA("Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Version/4.0 Chrome/126 Mobile");
    expect(openAppUrl("/claim/NS-1", "claim=NS-1")).toBe(`${PLAY_URL}&referrer=claim%3DNS-1`);
  });

  test("other devices get the Play Store page", () => {
    setUA("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)");
    expect(openAppUrl("/claim/NS-1")).toBe(PLAY_URL);
    expect(playUrl("claim=NS-1")).toBe(`${PLAY_URL}&referrer=claim%3DNS-1`);
  });

  test("a link that opened the app becomes an in-app page", () => {
    expect(appPathFromUrl("neksathi://open/claim/NS-2612-000001")).toBe("/activate?serial=NS-2612-000001");
    expect(appPathFromUrl("https://neksathi.in/claim/NS-2612-000001?x=1")).toBe("/activate?serial=NS-2612-000001");
    expect(appPathFromUrl("https://api.neksathi.in/scan/abc123")).toBe("/scan/abc123");
    expect(appPathFromUrl("neksathi://open/dashboard")).toBe("/dashboard");
    expect(appPathFromUrl("https://neksathi.in/admin")).toBe("");
    // back from the payment page in the browser
    expect(appPathFromUrl("neksathi://open/pay/return?order_id=ns_b12b5356259645e8bd9cc9838b6a")).toBe("/pay/return?order_id=ns_b12b5356259645e8bd9cc9838b6a");
    expect(appPathFromUrl("neksathi://open/pay/return?order_id=x")).toBe("");
    expect(appPathFromUrl("neksathi://open/pay/return?order_id=ns_abc123/../../admin")).toBe("");
    expect(appPathFromUrl("neksathi://open/back")).toBe("");
    expect(appPathFromUrl("https://neksathi.in/claim/../../etc")).toBe("");
  });

  test("the sticker comes back from the Play Store referrer", () => {
    expect(claimFromReferrer("claim=NS-2612-000001&utm_source=x")).toBe("NS-2612-000001");
    expect(claimFromReferrer("utm_source=google-play&utm_medium=organic")).toBe("");
    expect(claimFromReferrer("claim=<script>")).toBe("");
    expect(claimFromReferrer(null)).toBe("");
  });
});
