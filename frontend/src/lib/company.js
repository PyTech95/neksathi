// Company facts and the few numbers printed on the policy pages (Terms,
// Refund and cancellation, Shipping, Privacy). Change them here and every
// page follows. A line left empty ("") is simply not shown.
export const COMPANY = {
  brand: "Nek Sathi",
  legalName: "Nek Sathi Pvt. Ltd.",
  site: "https://neksathi.in",
  courtsAt: "Gurugram, Haryana",
  // Fill these four when you have them. They are shown in the "Contact us" part of every policy.
  registeredAddress: "",      // full registered office address
  supportEmail: "",           // for example support@neksathi.in
  supportPhone: "",           // for example +91 98xxx xxxxx
  grievanceOfficer: "",       // name of the person who handles complaints
};

export const POLICY = {
  updated: "2 December 2026",
  dispatchWorkingDays: 2,        // an order is printed and given to the courier within this many working days
  deliveryDaysMin: 3,            // usual delivery time after the courier collects the parcel
  deliveryDaysMax: 8,
  replacementDays: 7,            // tell us about a damaged or wrong sticker within this many days of delivery
  refundWorkingDays: "5 to 7",   // time for an approved refund to reach the customer
  replyWorkingDays: 2,           // we aim to answer a request within this many working days
  graceDays: 3,                  // days after a plan ends before scans are paused (same as GRACE_DAYS on the server)
};
