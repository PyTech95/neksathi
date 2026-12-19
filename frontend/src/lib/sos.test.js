import { pickSmsTargets } from "./sos";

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
