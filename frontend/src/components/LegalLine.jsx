// "By continuing you agree to our Terms and Privacy policy" (sign-up) and
// "By paying you agree to our Terms and Refund policy" (checkout).
// The links open the pages on the website in a new tab, so a form that is
// half filled is not lost.
import { COMPANY } from "@/lib/company";
import { useT } from "@/lib/i18n";

export default function LegalLine({ kind = "signup", style }) {
  const { t } = useT();
  const a = (path, key) => <a href={`${COMPANY.site}${path}`} target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent, #e92546)", textDecoration: "underline" }} data-testid={`legal-link-${path.slice(1)}`}>{t(key)}</a>;
  return (
    <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.5, margin: "10px 0 0", ...style }} data-testid={`legal-line-${kind}`}>
      {t(kind === "pay" ? "legal.byPaying" : "legal.bySignup")} {a("/terms", "legal.terms")} {t("legal.and")}{" "}
      {kind === "pay" ? a("/refund-policy", "legal.refund") : a("/privacy", "legal.privacy")}{t("legal.end")}
    </p>
  );
}
