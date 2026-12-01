import React from "react";
import { COMPANY } from "@/lib/company";

export default function PrivacyPolicy() {
  return (
    <section
      style={{
        minHeight: "100vh",
        background: "#07070D",
        color: "#E8E8F5",
        padding: "60px 20px",
      }}
    >
      <article
        style={{
          maxWidth: "900px",
          margin: "0 auto",
          background: "#0D0D1A",
          border: "1px solid rgba(255,77,103,.30)",
          borderRadius: "24px",
          padding: "32px",
          lineHeight: "1.7",
        }}
      >
        <h1>Privacy Policy — NekSathi</h1>

        <p>
          <strong>Last updated:</strong> December 2, 2026
        </p>

        <p>
          NekSathi is a safety and Smart QR platform designed to help
          vehicle owners, families and users communicate during safety,
          vehicle and emergency situations.
        </p>

        <h2>1. Information we collect</h2>

        <p>
          Depending on the features you use, NekSathi may process your
          name, phone number, email address, profile information, vehicle
          information, Smart QR information, family safety information,
          incident reports, support requests and account information.
        </p>

        <h2>2. Camera and photos</h2>

        <p>
          NekSathi may access your camera when you choose to scan a Smart
          QR code or capture evidence related to an incident such as wrong
          parking, vehicle blocking, vehicle damage or another safety
          report.
        </p>

        <p>
          Incident reports may include a vehicle or scene photograph and,
          where the safety-reporting feature requires it, reporter evidence.
          These images are used to support the safety report and provide
          relevant information to the vehicle owner.
        </p>

        <h2>3. Location information</h2>

        <p>
          With your permission, NekSathi may process precise or approximate
          location information for safety features including incident
          location, SOS, family safety, live-location sharing, safe zones
          and related map functionality.
        </p>

        <h2>4. Microphone and voice calling</h2>

        <p>
          NekSathi uses microphone access when you initiate or answer a
          secure in-app voice call. The feature is designed so users can
          communicate without exposing the vehicle owner's personal phone
          number to the person scanning a Smart QR code.
        </p>

        <h2>5. Notifications and device information</h2>

        <p>
          NekSathi may process notification tokens and limited device
          information required to provide safety alerts, incident updates,
          incoming-call notifications and other app functionality.
        </p>

        <h2>6. Vehicle and incident information</h2>

        <p>
          Smart QR reports may include the type of incident, vehicle
          identifier, photographs, time, location, optional reporter phone
          number, owner response and incident status.
        </p>

        <h2>7. How we use information</h2>

        <p>
          We use information to operate NekSathi, authenticate users,
          provide Smart QR and safety functionality, deliver incident and
          emergency alerts, enable secure communication, provide family and
          theft-protection functionality, maintain account security,
          provide customer support and improve reliability.
        </p>

        <h2>8. Service providers</h2>

        <p>
          We may use technology and infrastructure providers to operate
          NekSathi, including cloud hosting, databases, notification,
          communication and security services. Such providers process data
          only as necessary to provide the relevant service.
        </p>

        <p>
          <strong>Delivery.</strong> When you order a QR sticker, we give
          your name, delivery address and mobile number to our courier
          partner and to the courier company that carries your parcel, so
          that it can be delivered and tracked.
        </p>

        <p>
          <strong>Payments.</strong> Online payments are handled by our
          payment gateway partners. We do not see or store your card number,
          UPI PIN or net-banking password. We keep the payment reference,
          the amount and the status.
        </p>

        <p>
          <strong>Messages and calls.</strong> OTPs, alerts, order updates
          and masked calls are sent through SMS, WhatsApp, calling and push
          notification providers, who receive your mobile number or device
          token for that purpose.
        </p>

        <h2 id="orders">9. Orders, payments and wallet</h2>

        <p>
          We keep a record of your orders, delivery address, courier
          tracking, plan purchases and renewals, wallet entries, referral
          rewards and coupons used. If a distributor activated your QR, that
          distributor can see your name, mobile number, vehicle number and
          plan dates, so that they can support you.
        </p>

        <h2 id="support-staff">10. Our support staff</h2>

        <p>
          Authorised NekSathi staff can view account information when they
          need it to help you, process an order or prevent misuse. Changes
          made by staff are recorded.
        </p>

        <h2>11. Data selling</h2>

        <p>
          NekSathi does not sell personal information.
        </p>

        <h2>12. Data security</h2>

        <p>
          We use reasonable administrative and technical safeguards
          designed to protect information against unauthorized access,
          alteration, disclosure or destruction.
        </p>

        <p>
          Communications with NekSathi services are transmitted using
          secure HTTPS connections where supported.
        </p>

        <h2>13. Data retention</h2>

        <p>
          We retain information only for as long as reasonably necessary
          for providing the service, security, fraud prevention, legal
          obligations and legitimate operational requirements.
        </p>

        <h2>14. Account and data deletion</h2>

        <p>
          Users may request deletion of their NekSathi account and
          associated personal data through the account deletion option
          available in the app or through our account deletion page:
        </p>

        <p>
          <a
            href="/delete-account"
            style={{
              color: "#e92546",
              textDecoration: "none",
            }}
          >
            https://neksathi.in/delete-account
          </a>
        </p>

        <p>
          When an account is deleted, your vehicles, tags, contacts, photos,
          locations and support messages are removed. We keep payment and
          order records, because accounting and tax law require them, and a
          small note that the deletion took place: its date and reason, the
          last four digits of the mobile number and a masked form of the
          email address.
        </p>

        <p>
          Certain information may be retained where required for legal,
          security, fraud-prevention or regulatory purposes.
        </p>

        <h2>15. Children's privacy</h2>

        <p>
          NekSathi is not intended for children to independently provide
          personal information without appropriate parental or guardian
          involvement where required by applicable law.
        </p>

        <h2>16. Changes to this policy</h2>

        <p>
          We may update this Privacy Policy when NekSathi features or legal
          requirements change. The latest version will be published on this
          page with its updated date.
        </p>

        <h2>17. Contact and operator</h2>

        <p>
          NekSathi is operated by <strong>{COMPANY.legalName}</strong>{String(COMPANY.legalName).trim().endsWith(".") ? "" : "."}
          {COMPANY.registeredAddress && <><br />Registered office: {COMPANY.registeredAddress}</>}
          {COMPANY.supportEmail && <><br />Email: <a href={`mailto:${COMPANY.supportEmail}`} style={{ color: "#e92546", textDecoration: "none" }}>{COMPANY.supportEmail}</a></>}
          {COMPANY.supportPhone && <><br />Phone: {COMPANY.supportPhone}</>}
          {COMPANY.grievanceOfficer && <><br />Grievance officer: {COMPANY.grievanceOfficer}</>}
        </p>

        <p>
          For any question or request about your information, write to us
          from the{" "}
          <a href="/contact" style={{ color: "#e92546", textDecoration: "none" }}>Contact page</a>{" "}
          or from Support in the app.
        </p>

        <p>
          Technology by{" "}
          <a
            href="https://pytechdigital.com"
            target="_blank"
            rel="noopener noreferrer"
            style={{
              color: "#e92546",
              textDecoration: "none",
              fontWeight: "700",
            }}
          >
            PyTech
          </a>
        </p>

        <p>
          <a href="/terms" style={{ color: "#e92546", textDecoration: "none" }}>Terms of use</a> ·{" "}
          <a href="/refund-policy" style={{ color: "#e92546", textDecoration: "none" }}>Refund and cancellation</a> ·{" "}
          <a href="/shipping-policy" style={{ color: "#e92546", textDecoration: "none" }}>Shipping and delivery</a>
        </p>
      </article>
    </section>
  );
}
