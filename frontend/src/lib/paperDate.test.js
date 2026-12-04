import { findExpiry, datesIn } from "./paperDate";

test("a date after an end-date word wins, however it is printed", () => {
  expect(findExpiry("POLLUTION UNDER CONTROL CERTIFICATE Date of Test 13/03/2026 Valid upto 12/03/2027 Reg No HR26DK8337")).toEqual({ date: "2027-03-12", sure: true });
  expect(findExpiry("Policy period From 05-Mar-2026 To 04-Mar-2027 midnight")).toEqual({ date: "2027-03-04", sure: true });
  expect(findExpiry("Expiry Date: 2031-11-30")).toEqual({ date: "2031-11-30", sure: true });
  expect(findExpiry("Validity (NT) 12 March 2040   DOB 01-01-1990")).toEqual({ date: "2040-03-12", sure: true });
  expect(findExpiry("valid till Mar 5, 2027")).toEqual({ date: "2027-03-05", sure: true });
  expect(findExpiry("Valid Upto : 07.08.27")).toEqual({ date: "2027-08-07", sure: true });
});

test("with no such word, the latest date that is not a date of issue", () => {
  expect(findExpiry("Fitness 10/01/2026 certificate 09/01/2028")).toEqual({ date: "2028-01-09", sure: false });
  expect(findExpiry("Issue Date 10/01/2026")).toBeNull();
  expect(findExpiry("Date of issue 10/01/2026 next 09/07/2026")).toEqual({ date: "2026-07-09", sure: false });
});

test("things that only look like dates are left out", () => {
  expect(findExpiry("Chassis 31/02/2027 engine 45/13/2027 phone 9811100001")).toBeNull();
  expect(findExpiry("")).toBeNull();
  expect(findExpiry("no date here")).toBeNull();
  expect(datesIn("12/03/2027 and 12/03/2027").length).toBe(2);
  expect(findExpiry("DOB 12/03/1988")).toBeNull();          // years before 2000 are never an end date
});
