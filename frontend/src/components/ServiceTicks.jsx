// Admin: which safety services a plan unlocks (tick boxes).
export const SERVICE_LABELS = [
  ["theft", "Phone theft protection"],
  ["family", "Family and live location"],
  ["zones", "Safe zones"],
  ["sos_plus", "SOS plus"],
  ["road", "Road safety"],
];
export const servicesText = (list) => (list == null ? "All safety services"
  : list.length ? list.map((k) => (SERVICE_LABELS.find(([v]) => v === k) || [k, k])[1]).join(", ") : "No safety service");

export default function ServiceTicks({ value, onChange, testid = "plan-services", label = "Also unlocks these safety services", hint }) {
  const list = value || [];
  return (
    <div className="field" data-testid={testid}>
      <label>{label}</label>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {SERVICE_LABELS.map(([k, name]) => {
          const on = list.includes(k);
          return (
            <label key={k} className="chip" style={{ cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 8, padding: "8px 12px", fontSize: 13, textTransform: "none", letterSpacing: 0, background: on ? "rgba(233,37,70,.14)" : undefined, borderColor: on ? "rgba(233,37,70,.5)" : undefined }}>
              <input type="checkbox" checked={on} style={{ margin: 0, accentColor: "#e92546" }} data-testid={`${testid}-${k}`}
                onChange={() => onChange(on ? list.filter((x) => x !== k) : [...list, k])} />
              {name}
            </label>
          );
        })}
      </div>
      <small className="muted" style={{ fontSize: 11.5 }}>{hint || "While this plan is active the buyer can use the ticked services. Basic SOS is always free."}</small>
    </div>
  );
}
