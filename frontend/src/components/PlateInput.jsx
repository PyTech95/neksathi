import { lazy, Suspense, useState } from "react";
import { Camera } from "lucide-react";
import { cleanPlate, isValidPlate } from "@/lib/vehicleData";
import { useT } from "@/lib/i18n";

// The scanner (and the OCR engine behind it) is only downloaded when opened.
const PlateScanner = lazy(() => import("@/components/PlateScanner"));

// Shared vehicle-number input: always UPPERCASE, no spaces, and live-validated
// against the Indian standard + BH-series formats. Shows a red border + message
// when what's typed doesn't look like a real number. `onChange` receives the
// cleaned (upper, no-space) value. Used by Dashboard / BuyQR / Claim / DealerAssign.
// Pass `scan` to add a camera button that reads the number off the plate.
export default function PlateInput({ value, onChange, label, testid = "vehicle-plate", required = true, scan = false }) {
  const { t } = useT();
  const [scanning, setScanning] = useState(false);
  const invalid = (value || "").length > 0 && !isValidPlate(value);
  const input = (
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
      style={{ textTransform: "uppercase", ...(scan ? { flex: 1, minWidth: 0 } : null), ...(invalid ? { borderColor: "var(--danger)" } : null) }}
    />
  );
  return (
    <div className="field">
      {label !== null && <label>{label || t("veh.number")}</label>}
      {scan ? (
        <div style={{ display: "flex", gap: 8, alignItems: "stretch" }}>
          {input}
          <button type="button" className="btn btn-ghost" onClick={() => setScanning(true)} aria-label="Scan the number plate with the camera" data-testid={`${testid}-scan`} style={{ whiteSpace: "nowrap" }}>
            <Camera size={17} /> Scan
          </button>
        </div>
      ) : input}
      {invalid && (
        <p style={{ color: "var(--danger)", fontSize: 12, marginTop: 5, marginBottom: 0 }} data-testid={`${testid}-error`}>
          {t("veh.numberInvalid")}
        </p>
      )}
      {scanning && (
        <Suspense fallback={null}>
          <PlateScanner onDetected={(plate) => { onChange(cleanPlate(plate)); setScanning(false); }} onCancel={() => setScanning(false)} />
        </Suspense>
      )}
    </div>
  );
}
