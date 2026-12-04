import api, { SIGNED_OUT_KEY, signedOutElsewhere } from "./api";

// what the server sends when this account was signed in on another phone
const refused = (token) => ({ response: { status: 401, data: { detail: "This account was signed in on another phone.", code: "signed_in_elsewhere" } }, config: { headers: { Authorization: `Bearer ${token}` } } });
const onError = (error) => api.interceptors.response.handlers[0].rejected(error).catch((e) => e);

beforeEach(() => localStorage.clear());

test("signed in on another phone: this phone drops its token and leaves a note", async () => {
  localStorage.setItem("nk_token", "OLD");
  let told = 0; const hear = () => { told += 1; };
  window.addEventListener("nk-signed-out", hear);
  const e = await onError(refused("OLD"));
  window.removeEventListener("nk-signed-out", hear);
  expect(signedOutElsewhere(e)).toBe(true);                 // the page still gets its error
  expect(localStorage.getItem("nk_token")).toBeNull();
  expect(localStorage.getItem(SIGNED_OUT_KEY)).toBe("elsewhere");
  expect(told).toBe(1);
});

test("a late answer to an old request does not sign out a new sign-in on this phone", async () => {
  localStorage.setItem("nk_token", "NEW");
  await onError(refused("OLD"));
  expect(localStorage.getItem("nk_token")).toBe("NEW");
  expect(localStorage.getItem(SIGNED_OUT_KEY)).toBeNull();
});

test("any other refusal is left to the page", async () => {
  localStorage.setItem("nk_token", "T");
  for (const data of [{ detail: "Invalid or expired token" }, { detail: "Account suspended" }, undefined]) {
    await onError({ response: { status: 401, data }, config: { headers: { Authorization: "Bearer T" } } });
  }
  await onError({ response: { status: 403, data: { code: "signed_in_elsewhere" } }, config: { headers: { Authorization: "Bearer T" } } });
  await onError(new Error("Network Error"));
  expect(localStorage.getItem("nk_token")).toBe("T");
  expect(localStorage.getItem(SIGNED_OUT_KEY)).toBeNull();
});
