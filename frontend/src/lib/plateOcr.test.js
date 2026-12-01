import { extractPlate, createPlateVoter, findTextBox, binarizeForOcr } from "./plateOcr";

describe("extractPlate", () => {
  it("reads a clean one-line plate", () => {
    expect(extractPlate("HR 26 DK 8337\n")).toEqual({ plate: "HR26DK8337", fixes: 0 });
    expect(extractPlate("HR98D7949")).toEqual({ plate: "HR98D7949", fixes: 0 });
    expect(extractPlate("DL 1 CAA 1111")).toEqual({ plate: "DL1CAA1111", fixes: 0 });
  });

  it("joins a two-line plate", () => {
    expect(extractPlate("KA05MN\n4821\n").plate).toBe("KA05MN4821");
  });

  it("reads the Bharat (BH) series", () => {
    expect(extractPlate("23 BH 1234 AB").plate).toBe("23BH1234AB");
  });

  it("ignores the IND badge and stray characters around the plate", () => {
    expect(extractPlate("IND MH12AB1234").plate).toBe("MH12AB1234");
    expect(extractPlate("NBR01PQ2680B").plate).toBe("BR01PQ2680");
  });

  it("fixes look-alike characters by position", () => {
    // O/0, I/1, S/5, B/8, T/7 are swapped depending on letter vs digit positions
    expect(extractPlate("HR26DKB33T")).toEqual({ plate: "HR26DK8337", fixes: 2 });
    expect(extractPlate("UP16BTOOO7").plate).toBe("UP16BT0007");
  });

  it("prefers the as-read number over a longer one that needs corrections", () => {
    // trailing junk from the plate frame must not turn an 8 into a B
    expect(extractPlate("HR26DK83378").plate).toBe("HR26DK8337");
  });

  it("collapses a zero that was read twice", () => {
    expect(extractPlate("WBO02AE\n7715").plate).toBe("WB02AE7715");
  });

  it("rejects text that is not a plate", () => {
    expect(extractPlate("")).toBeNull();
    expect(extractPlate("MARUTI SUZUKI")).toBeNull();
    expect(extractPlate("XX12AB1234")).toBeNull(); // XX is not a state code
    expect(extractPlate("HR26DK833")).toBeNull();  // number cut short
  });
});

describe("createPlateVoter", () => {
  it("accepts a number only after it was read twice", () => {
    const v = createPlateVoter(2);
    expect(v.add("HR26DK8337")).toBeNull();
    expect(v.add("HR26DK8387")).toBeNull();
    expect(v.add("HR26DK8337")).toBe("HR26DK8337");
    expect(v.add(null)).toBeNull();
  });
});

describe("image helpers", () => {
  // 60x30 grey "bumper" with a light plate holding dark vertical strokes (fake characters).
  const W = 60;
  const H = 30;
  const gray = new Uint8Array(W * H).fill(90);
  for (let y = 8; y < 22; y += 1) for (let x = 10; x < 50; x += 1) gray[y * W + x] = 235;
  for (let y = 11; y < 19; y += 1) for (let x = 14; x < 46; x += 4) { gray[y * W + x] = 20; gray[y * W + x + 1] = 20; }

  it("finds the band of characters", () => {
    const b = findTextBox(gray, W, H);
    expect(b.y).toBeLessThanOrEqual(11);
    expect(b.y + b.h).toBeGreaterThanOrEqual(19);
    expect(b.x).toBeLessThanOrEqual(14);
    expect(b.x + b.w).toBeGreaterThanOrEqual(46);
    expect(b.h).toBeLessThan(H); // tighter than the whole frame
  });

  it("returns the whole frame when there is no text", () => {
    expect(findTextBox(new Uint8Array(W * H).fill(120), W, H)).toEqual({ x: 0, y: 0, w: W, h: H });
  });

  it("keeps the characters and erases the dark surround", () => {
    const out = binarizeForOcr(gray, W, H);
    expect(out[0]).toBe(255);              // bumper (touches the edge) erased
    expect(out[12 * W + 14]).toBe(0);      // a character stroke stays as ink
    expect(out[12 * W + 16]).toBe(255);    // plate background is paper
  });

  it("turns light characters on a dark plate into black on white", () => {
    const inv = gray.map((v) => 255 - v);
    const out = binarizeForOcr(inv, W, H);
    expect(out[0]).toBe(255);
    expect(out[12 * W + 14]).toBe(0);
    expect(out[12 * W + 16]).toBe(255);
  });
});
