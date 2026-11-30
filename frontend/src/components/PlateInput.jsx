import { cleanPlate, isValidPlate } from "@/lib/vehicleData";
import { useT } from "@/lib/i18n";

// Shared vehicle-number input: always UPPERCASE, no spaces, and live-validated
// against the Indian standard + BH-series formats. Shows a red border + message
// when what's typed doesn't look like a real number. `onChange` receives the
// cleaned (upper, no-space) value. Used by Dashboard / BuyQR / Claim.
export default function PlateInput({ value, onChange, label, testid = "vehicle-plate", required = true }) {
  const { t } = useT();
  const invalid = (value || "").length > 0 && !isValidPlate(value);
  return (
    <div className="field">
      {label !== null && <label>{label || t("veh.number")}</label>}
      <input
        className="input"
        value={value || ""}
        onChange={(e) => onChange(cleanPlate(e.target.value))}
        required={required}
        data-testid={testid}
        placeholder="HR09AB1235"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        inputMode="text"
        maxLength={11}
        style={{ textTransform: "uppercase", ...(invalid ? { borderColor: "var(--danger)" } : null) }}
      />
      {invalid && (
        <p style={{ color: "var(--danger)", fontSize: 12, marginTop: 5, marginBottom: 0 }} data-testid={`${testid}-error`}>
          {t("veh.numberInvalid")}
        </p>
      )}
    </div>
  );
}
