import { pickSmsTargets, gatherTelemetry } from "./sos";

describe("pickSmsTargets", () => {
  test("pulls numbers + text, dedupes and trims", () => {
    const { numbers, text } = pickSmsTargets({
      sms_text: "  🆘 SOS! Ravi needs help  ",
      sms_targets: [
        { name: "Mom", phone: " +9199111 " },
        { name: "Dad", phone: "+9199222" },
        { name: "Dup", phone: "+9199111" }, // duplicate dropped
        { name: "NoPhone" },                 // skipped
      ],
    });
    expect(numbers).toEqual(["+9199111", "+9199222"]);
    expect(text).toBe("🆘 SOS! Ravi needs help");
  });

  test("safe on empty / missing shapes", () => {
    expect(pickSmsTargets(null)).toEqual({ numbers: [], text: "" });
    expect(pickSmsTargets({})).toEqual({ numbers: [], text: "" });
    expect(pickSmsTargets({ sms_targets: "nope" })).toEqual({ numbers: [], text: "" });
  });

  test("accepts `number` as well as `phone`", () => {
    const { numbers } = pickSmsTargets({ sms_text: "x", sms_targets: [{ number: "+91999" }] });
    expect(numbers).toEqual(["+91999"]);
  });
});

describe("gatherTelemetry", () => {
  test("converts GPS speed m/s to km/h and reads battery + network", async () => {
    navigator.getBattery = async () => ({ level: 0.44 });
    Object.defineProperty(navigator, "connection", { value: { effectiveType: "4g" }, configurable: true });
    const t = await gatherTelemetry({ speed: 10 }); // 10 m/s = 36 km/h
    expect(t.speed_kmh).toBe(36);
    expect(t.battery).toBe(44);
    expect(t.network).toBe("4g");
    delete navigator.getBattery;
    try { delete navigator.connection; } catch (_) {}
  });

  test("safe when GPS speed missing / no APIs", async () => {
    const t = await gatherTelemetry({});
    expect(t.speed_kmh).toBeUndefined();
  });
});
