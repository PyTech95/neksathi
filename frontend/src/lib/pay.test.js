// Paying from the app: a page inside the app has the address https://localhost,
// which Cashfree refuses, so the app pays on the website in the phone's browser.
import { Capacitor } from "@capacitor/core";
import { isCheckoutWaiting, payPageUrl, runCheckout } from "./pay";

jest.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: jest.fn(() => false) }, registerPlugin: jest.fn(() => ({})) }));
jest.mock("@capacitor/app", () => ({ App: { addListener: jest.fn(async () => ({ remove: jest.fn() })) } }));

const ORDER = { provider: "cashfree", payment_session_id: "session_a1VXIPJo8kh7IBigVXX8LgTMupQW_cu25FS8", cf_mode: "production", pay_page: "https://neksathi.in/pay/start" };
const setVisible = (v) => { Object.defineProperty(document, "visibilityState", { value: v, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); };

describe("the website page the app pays on", () => {
  test("uses the address the server gives, with the session after the #", () => {
    expect(payPageUrl(ORDER)).toBe(`https://neksathi.in/pay/start#sid=${ORDER.payment_session_id}&mode=production&app=1`);
    expect(payPageUrl({ ...ORDER, cf_mode: "sandbox" })).toContain("&mode=sandbox&");
  });
  test("never uses a localhost or http address", () => {
    for (const bad of ["https://localhost/pay/start", "http://neksathi.in/pay/start", "", undefined, "https://neksathi.in/pay/start?x=1"]) {
      expect(payPageUrl({ ...ORDER, pay_page: bad }).startsWith("https://neksathi.in/pay/start#sid=")).toBe(true);
    }
  });
});

describe("Cashfree checkout started in the app", () => {
  const realLocation = window.location;
  let assign;
  beforeEach(() => {
    jest.useFakeTimers();
    Capacitor.isNativePlatform.mockReturnValue(true);
    assign = jest.fn();
    delete window.location;
    window.location = { ...realLocation, assign };
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  });
  afterEach(() => { jest.useRealTimers(); window.location = realLocation; Capacitor.isNativePlatform.mockReturnValue(false); });

  test("opens the website pay page, waits, and finishes when the customer is back", async () => {
    let result = null;
    const p = runCheckout(ORDER).then((r) => { result = r; });
    await Promise.resolve();
    expect(assign).toHaveBeenCalledWith(payPageUrl(ORDER));
    expect(isCheckoutWaiting()).toBe(true);
    setVisible("hidden");                       // the browser opened
    jest.advanceTimersByTime(60000);            // paying takes a while: still waiting
    await Promise.resolve();
    expect(result).toBe(null);
    setVisible("visible");                      // back in the app
    jest.advanceTimersByTime(1000);
    await p;
    expect(result).toEqual({ cashfree: true });
    expect(isCheckoutWaiting()).toBe(false);
  });

  test("coming to the front without having left does nothing", async () => {
    let result = null;
    const p = runCheckout(ORDER).then((r) => { result = r; }, () => { result = "failed"; });
    await Promise.resolve();
    setVisible("visible");
    jest.advanceTimersByTime(2000);
    await Promise.resolve();
    expect(result).toBe(null);
    expect(isCheckoutWaiting()).toBe(true);
    setVisible("hidden"); setVisible("visible"); jest.advanceTimersByTime(1000);
    await p;
    expect(result).toEqual({ cashfree: true });
  });

  test("says so when the browser never opened", async () => {
    let error = null;
    const p = runCheckout(ORDER).catch((e) => { error = e; });
    await Promise.resolve();
    jest.advanceTimersByTime(8100);
    await p;
    expect(error.message).toMatch(/Could not open the payment page/);
    expect(isCheckoutWaiting()).toBe(false);
  });

  test("the website itself still opens the pop-up (not this flow)", async () => {
    Capacitor.isNativePlatform.mockReturnValue(false);
    runCheckout(ORDER).catch(() => {});
    await Promise.resolve();
    expect(assign).not.toHaveBeenCalled();
    expect(isCheckoutWaiting()).toBe(false);
  });
});
