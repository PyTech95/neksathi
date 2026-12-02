// A failed load of the map code is tried again (it used to be final).
test("the map code is tried again after a failed load", async () => {
  jest.useFakeTimers();
  jest.resetModules();
  delete window.L;
  const scripts = [];
  const add = jest.spyOn(document.body, "appendChild").mockImplementation((el) => { scripts.push(el); return el; });
  const { loadLeaflet } = require("./leaflet");
  let got = null;
  const p = loadLeaflet().then((L) => { got = L; });
  expect(loadLeaflet()).toBe(loadLeaflet());                 // one load for every caller
  expect(scripts).toHaveLength(1);
  expect(scripts[0].src).toContain("unpkg.com");
  scripts[0].onerror(new Event("error"));                     // offline
  jest.advanceTimersByTime(1600);
  expect(scripts).toHaveLength(2);
  expect(scripts[1].src).toContain("jsdelivr.net");           // the second CDN
  scripts[1].onerror(new Event("error"));
  window.dispatchEvent(new Event("online"));                  // back online: at once, no waiting
  expect(scripts).toHaveLength(3);
  window.L = { map: () => ({}) };
  scripts[2].onload();
  await p;
  expect(got).toBe(window.L);
  add.mockRestore();
  jest.useRealTimers();
  delete window.L;
});
