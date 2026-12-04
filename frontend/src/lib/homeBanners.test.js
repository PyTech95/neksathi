import { cleanBanners, safeLink, slidesOf, readBanners, saveBanners } from "./homeBanners";

const OWN = [{ k: "car" }, { k: "activate" }];
const one = (id, extra = {}) => ({ id, title: `Offer ${id}`, link: "/shop", image: `/public/home-banners/${id}/image?v=1`, ...extra });

test("a tap goes to a page of the app or an https address, nothing else", () => {
  expect(safeLink("/shop?add=car")).toBe("/shop?add=car");
  expect(safeLink(" https://neksathi.in/offers ")).toBe("https://neksathi.in/offers");
  for (const bad of ["javascript:alert(1)", "//evil.example", "http://neksathi.in", "shop", "/a<b>", "https://a b.com", null, undefined, ""]) {
    expect(safeLink(bad)).toBe("");
  }
});

test("what the server sent is cleaned", () => {
  const got = cleanBanners({ items: [one("A"), { id: "B", image: "https://evil.example/x.png" }, null, one("C", { link: "javascript:1" })], builtin: false });
  expect(got.items.map((b) => b.id)).toEqual(["A", "C"]);
  expect(got.items[1].link).toBe("");
  expect(got.builtin).toBe(false);
  expect(cleanBanners(null)).toEqual({ items: [], builtin: true });
  expect(cleanBanners({ items: "x" })).toEqual({ items: [], builtin: true });
});

test("the admin's banners come first, the app's own slides after them", () => {
  const s = slidesOf(cleanBanners({ items: [one("A"), one("B")] }), OWN, "https://api.example/api");
  expect(s.map((x) => x.k)).toEqual(["b-A", "b-B", "car", "activate"]);
  expect(s[0].img).toBe("https://api.example/api/public/home-banners/A/image?v=1");
});

test("the app's own slides can be switched off, but the slider is never empty", () => {
  const off = cleanBanners({ items: [one("A")], builtin: false });
  expect(slidesOf(off, OWN, "").map((x) => x.k)).toEqual(["b-A"]);
  expect(slidesOf(cleanBanners({ items: [], builtin: false }), OWN, "").map((x) => x.k)).toEqual(["car", "activate"]);
  expect(slidesOf(off, OWN, "", new Set(["A"])).map((x) => x.k)).toEqual(["car", "activate"]);   // its picture did not load
  expect(slidesOf(null, OWN, "").map((x) => x.k)).toEqual(["car", "activate"]);
});

test("the last list is kept on the phone", () => {
  localStorage.clear();
  expect(readBanners()).toBeNull();
  saveBanners(cleanBanners({ items: [one("A")], builtin: false }));
  expect(readBanners()).toEqual({ items: [{ id: "A", title: "Offer A", link: "/shop", image: "/public/home-banners/A/image?v=1" }], builtin: false });
  localStorage.setItem("ns_home_banners_v1", "{broken");
  expect(readBanners()).toBeNull();
});

test("a banner's tablet and computer pictures are kept only when they are ours", () => {
  const got = cleanBanners({ items: [one("A", { image_tablet: "/public/home-banners/A/image?size=tablet&v=2", image_desktop: "https://evil.example/d.png" }), one("B")] });
  expect(got.items[0].image_tablet).toBe("/public/home-banners/A/image?size=tablet&v=2");
  expect("image_desktop" in got.items[0]).toBe(false);
  const s = slidesOf(got, OWN, "https://api.example/api");
  expect(s[0].imgTablet).toBe("https://api.example/api/public/home-banners/A/image?size=tablet&v=2");
  expect(s[0].imgDesktop).toBeUndefined();
  expect("imgTablet" in s[1]).toBe(false);
});
