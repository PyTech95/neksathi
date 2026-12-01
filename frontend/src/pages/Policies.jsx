// Terms of use, Refund and cancellation policy, Shipping and delivery policy.
// The words describe how the app really works (when a plan starts, what
// happens after it ends, how an order is sent). Company details and the few
// numbers come from lib/company.js, so they are changed in one place.
import React from "react";
import { Capacitor } from "@capacitor/core";
import { COMPANY as C, POLICY as P } from "@/lib/company";

const link = { color: "#e92546", textDecoration: "none" };
const ul = { listStyle: "disc", paddingLeft: 22, margin: "0 0 10px" };
const li = { display: "list-item", marginBottom: 4 };
// "Nek Sathi Pvt. Ltd." already ends with a full stop: do not print two.
const stop = (text) => (String(text).trim().endsWith(".") ? "" : ".");

// Same frame as the Privacy policy page, so all four pages look alike.
function PolicyShell({ title, children, testid }) {
  return (
    <section style={{ minHeight: "100vh", background: "#07070D", color: "#E8E8F5", padding: "60px 20px" }} data-testid={testid}>
      <article style={{ maxWidth: "900px", margin: "0 auto", background: "#0D0D1A", border: "1px solid rgba(255,77,103,.30)", borderRadius: "24px", padding: "32px", lineHeight: "1.7" }}>
        <h1>{title} — {C.brand}</h1>
        <p><strong>Last updated:</strong> {P.updated}</p>
        {children}
        <ContactBlock />
        <OtherPolicies />
      </article>
    </section>
  );
}

// In the app, "contact us" means the Support page; on the website, the Contact page.
const contactHref = () => { try { return Capacitor.isNativePlatform() ? "/support" : "/contact"; } catch { return "/contact"; } };

function ContactBlock() {
  return (
    <>
      <h2>Contact us</h2>
      <p>
        {C.brand} is operated by <strong>{C.legalName}</strong>{stop(C.legalName)}
        {C.registeredAddress && <><br />Registered office: {C.registeredAddress}</>}
        {C.supportEmail && <><br />Email: <a href={`mailto:${C.supportEmail}`} style={link}>{C.supportEmail}</a></>}
        {C.supportPhone && <><br />Phone: <a href={`tel:${C.supportPhone.replace(/\s/g, "")}`} style={link}>{C.supportPhone}</a></>}
        {C.grievanceOfficer && <><br />Grievance officer: {C.grievanceOfficer}</>}
      </p>
      <p>
        To ask a question, make a request or raise a complaint, write to us from{" "}
        <a href={contactHref()} style={link} data-testid="policy-contact-link">the Contact page</a> or from Support in the app.
        Please include your registered mobile number and, for an order, the vehicle number. We aim to reply within {P.replyWorkingDays} working days.
      </p>
    </>
  );
}

function OtherPolicies() {
  return (
    <p data-testid="policy-links">
      <a href="/terms" style={link}>Terms of use</a> · <a href="/refund-policy" style={link}>Refund and cancellation</a> ·{" "}
      <a href="/shipping-policy" style={link}>Shipping and delivery</a> · <a href="/privacy" style={link}>Privacy policy</a>
    </p>
  );
}

export function TermsPage() {
  return (
    <PolicyShell title="Terms of Use" testid="terms-page">
      <p>
        These terms are an agreement between you and {C.legalName} ("{C.brand}", "we", "us"). By creating an account,
        buying a plan or using a {C.brand} QR, you agree to them. If you do not agree, please do not use the service.
      </p>

      <h2>1. What {C.brand} is</h2>
      <p>
        {C.brand} gives you QR stickers and tags for your vehicle and belongings. When someone scans your QR they can
        alert you or call you without seeing your phone number. The app also has family safety, SOS and phone
        protection features.
      </p>
      <p>
        <strong>{C.brand} is a safety companion. It is not an emergency service, an insurance product or a tracking
        guarantee.</strong> In immediate danger, call 112 or your local emergency number.
      </p>

      <h2>2. Your account</h2>
      <ul style={ul}>
        <li style={li}>You sign in with your mobile number (OTP) or with your email and password. Give correct details and keep your number up to date, because alerts and calls go to it.</li>
        <li style={li}>You are responsible for what is done from your account. Do not share your login or OTP.</li>
        <li style={li}>You must be 18 or older, or use the app with a parent or guardian.</li>
      </ul>

      <h2>3. Plans, prices and payment</h2>
      <ul style={ul}>
        <li style={li}>Every plan has a price and a validity period, shown before you pay. Prices are in Indian rupees.</li>
        <li style={li}>Online payments are taken by our payment gateway partners. We do not see or store your card number, UPI PIN or net-banking password.</li>
        <li style={li}>When you order a QR sticker online, your plan starts on the day the sticker is delivered, so no days are lost while it travels.</li>
        <li style={li}>When a distributor activates a QR for you, the plan starts at once.</li>
        <li style={li}>A renewal adds its days to the validity you already have.</li>
        <li style={li}>When a plan ends, the QR keeps working for {P.graceDays} more days. After that, alerts and calls from scans are paused until you renew. Your account and details stay safe.</li>
      </ul>

      <h2>4. Wallet, referral and coupons</h2>
      <ul style={ul}>
        <li style={li}>Wallet balance can be used to pay for plans in the app. It cannot be withdrawn as cash or sent to another person.</li>
        <li style={li}>Referral discounts and rewards follow the rules shown in the app at the time. A reward given for a purchase is taken back if that purchase is refunded.</li>
        <li style={li}>A coupon can be used once by one customer and is not added on top of a referral discount.</li>
        <li style={li}>We may change or end an offer at any time. An offer already used on a paid order is not affected.</li>
      </ul>

      <h2>5. Delivery and refunds</h2>
      <p>
        Delivery is explained in our <a href="/shipping-policy" style={link}>Shipping and delivery policy</a>, and
        cancellations and refunds in our <a href="/refund-policy" style={link}>Refund and cancellation policy</a>. Both are part of these terms.
      </p>

      <h2>6. Fair use</h2>
      <p>You agree not to:</p>
      <ul style={ul}>
        <li style={li}>use scans, alerts or calls to harass, threaten or cheat anyone;</li>
        <li style={li}>send a false report or a photo that is not of the real situation;</li>
        <li style={li}>copy, change or resell a QR, or put a QR on a vehicle or item that is not yours;</li>
        <li style={li}>follow or watch a person without their knowledge and consent;</li>
        <li style={li}>try to break, overload or get into the service without permission.</li>
      </ul>
      <p>We may switch off an account or a QR that is used in these ways, and we may share information with the authorities when the law requires it.</p>

      <h2>7. People who scan a QR</h2>
      <p>
        If you scan a {C.brand} QR and send a report, the details you give (such as a photo, the place and, if you
        choose, your number) are shown to the owner so they can respond. Please report only what is true.
      </p>

      <h2>8. Distributors</h2>
      <p>
        {C.brand} QR stickers are also sold by authorised distributors. A distributor is an independent business. Their
        work with us is covered by a separate distributor agreement.
      </p>

      <h2>9. Availability</h2>
      <p>
        The service depends on your phone, its settings and permissions, your network, and on other companies that
        carry SMS, calls, notifications, payments and parcels. We work to keep everything running, but we cannot
        promise that every alert, call or message will always arrive, or arrive on time. We may add, change or remove
        features.
      </p>

      <h2>10. Our responsibility</h2>
      <p>
        {C.brand} helps people reach you; it cannot prevent theft, damage, an accident or any other loss, and we are
        not responsible for such loss. As far as the law allows, our total responsibility to you for any claim is
        limited to the amount you paid us for your plan in the 12 months before the claim. Nothing in these terms
        takes away rights that the law gives you as a consumer.
      </p>

      <h2>11. Our content</h2>
      <p>The {C.brand} name, logo, app, website and QR design belong to {C.legalName}{stop(C.legalName)} Please do not copy or use them without written permission.</p>

      <h2>12. Closing your account</h2>
      <p>
        You can ask us to delete your account at any time from the app or from our{" "}
        <a href="/delete-account" style={link}>Account deletion page</a>. Deleting an account does not refund the
        remaining days of a plan, and any wallet balance is lost.
      </p>

      <h2>13. Changes to these terms</h2>
      <p>We may update these terms when the service or the law changes. The new version is published on this page with its date. If you keep using {C.brand} after that, you accept the new terms.</p>

      <h2>14. Law and courts</h2>
      <p>These terms follow the laws of India. Any dispute will be heard by the courts at {C.courtsAt}.</p>
    </PolicyShell>
  );
}

export function RefundPolicy() {
  return (
    <PolicyShell title="Refund and Cancellation Policy" testid="refund-page">
      <p>This page explains when an order can be cancelled and when money is returned. It is part of our <a href="/terms" style={link}>Terms of use</a>.</p>

      <h2>1. Cancelling a QR sticker order</h2>
      <ul style={ul}>
        <li style={li}><strong>Before the sticker is printed:</strong> you can cancel and get a full refund. Write to us from Support in the app or the Contact page as soon as you can.</li>
        <li style={li}><strong>After the sticker is printed or sent:</strong> the order cannot be cancelled or refunded, because each sticker is printed for one vehicle or item and cannot be sold to anyone else.</li>
      </ul>
      <p>You can see on the order page in the app whether your sticker is already printed.</p>

      <h2>2. Damaged, wrong or missing sticker</h2>
      <ul style={ul}>
        <li style={li}>If the sticker arrives damaged, does not scan, or is not the one you ordered, tell us within {P.replacementDays} days of delivery with a photo. We send a new one free of cost.</li>
        <li style={li}>If the parcel is lost on the way and does not reach you, we send a new sticker free of cost.</li>
        <li style={li}>If the courier returns the parcel because the address or phone number was not correct, we contact you to correct it and send it again.</li>
      </ul>
      <p>Your plan starts only when the sticker is delivered, so you do not lose plan days in any of these cases.</p>

      <h2>3. Plan renewals</h2>
      <p>
        A renewal is not refunded once the plan has been extended. If you are charged twice for the same renewal, or
        money is taken but the plan is not extended, we return the extra amount in full.
      </p>

      <h2>4. Plans bought from a distributor</h2>
      <p>The same rules apply. If you paid a distributor in cash and a refund is due, it is arranged through that distributor.</p>

      <h2>5. Payment failed but money was deducted</h2>
      <p>
        If money leaves your account but the order or renewal does not show in the app, the bank usually returns it by
        itself within {P.refundWorkingDays} working days. If it does not, write to us with the date, the amount and
        the transaction or UTR number and we will trace it.
      </p>

      <h2>6. How a refund is paid</h2>
      <ul style={ul}>
        <li style={li}>An approved refund goes back to the same payment method you used. It normally reaches you within {P.refundWorkingDays} working days; the exact time depends on your bank.</li>
        <li style={li}>Wallet balance used on a refunded purchase is put back in your wallet.</li>
        <li style={li}>A referral reward given for a refunded purchase is taken back.</li>
        <li style={li}>A coupon used on a refunded purchase cannot be used again.</li>
      </ul>

      <h2>7. Wallet balance</h2>
      <p>Wallet balance is for paying for plans in the app. It cannot be withdrawn as cash, except where the law requires it.</p>

      <h2>8. Account deletion</h2>
      <p>Deleting your account does not refund the remaining days of a plan, and any wallet balance is lost. Please use your balance before you ask for deletion.</p>

      <h2>9. How to ask</h2>
      <p>Write to us from Support in the app or the Contact page. Give your registered mobile number, the vehicle number or item name, and what happened. For a damaged sticker, add a photo.</p>
    </PolicyShell>
  );
}

export function ShippingPolicy() {
  return (
    <PolicyShell title="Shipping and Delivery Policy" testid="shipping-page">
      <p>This page explains how a QR sticker ordered online reaches you. It is part of our <a href="/terms" style={link}>Terms of use</a>.</p>

      <h2>1. Where we deliver</h2>
      <p>
        We deliver across India through courier partners. If our courier partners cannot deliver to your PIN code, we
        tell you and refund the order in full. We do not deliver outside India.
      </p>

      <h2>2. Delivery charge</h2>
      <p>Delivery is included in the price you see before you pay. There is no separate delivery charge unless it is clearly shown at checkout.</p>

      <h2>3. How long it takes</h2>
      <ul style={ul}>
        <li style={li}>After payment, your sticker is printed and given to the courier, normally within {P.dispatchWorkingDays} working days.</li>
        <li style={li}>Delivery then usually takes {P.deliveryDaysMin} to {P.deliveryDaysMax} working days, depending on your location.</li>
        <li style={li}>These are estimates, not promises. Bad weather, strikes, holidays or a remote area can add time.</li>
      </ul>

      <h2>4. Tracking your parcel</h2>
      <p>
        You get a message when your parcel is sent, with the courier name and tracking number. As the courier shares
        updates, you also get a message when it is picked up, out for delivery and delivered. The order page in the
        app shows the courier name, the tracking number and where the parcel is.
      </p>

      <h2>5. Receiving the parcel</h2>
      <ul style={ul}>
        <li style={li}>Please give a full address with PIN code and a phone number that is switched on. The courier may call before delivery.</li>
        <li style={li}>If nobody is available, the courier normally tries again.</li>
        <li style={li}>If the parcel comes back to us, we contact you to arrange delivery again.</li>
      </ul>

      <h2>6. When your plan starts</h2>
      <p>For a sticker ordered online, the plan starts on the day the sticker is delivered. The days it spends in transit are not counted.</p>

      <h2>7. Damaged, wrong or missing sticker</h2>
      <p>We replace it free of cost. See our <a href="/refund-policy" style={link}>Refund and cancellation policy</a>.</p>

      <h2>8. Stickers from a distributor</h2>
      <p>A sticker bought from a distributor is handed to you in person, and the plan starts when the distributor activates it.</p>
    </PolicyShell>
  );
}
