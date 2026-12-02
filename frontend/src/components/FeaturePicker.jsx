// Tick list for "What this plan includes" (admin → Plans and Tag plans).
// The ticked lines are saved, in the order shown, and are what the customer
// reads on the plan card. A line that is not in the list can be typed in.
import { useState } from "react";
import { Check, Plus, ChevronDown, ChevronUp } from "lucide-react";
import { featureKey, uniqueFeatures } from "@/lib/planFeatures";

const slug = (s) => featureKey(s).replace(/ /g, "-");

export default function FeaturePicker({ value = [], onChange, options = [], more = [], lead, testid = "features" }) {
  const [typed, setTyped] = useState([]);       // lines added in this pop-up; they stay in the list even when unticked
  const [text, setText] = useState("");
  const [showMore, setShowMore] = useState(false);

  const chosen = new Map(value.map((f) => [featureKey(f), f]));
  // Ready-made lines first (in the plan's own wording when it has one), then the
  // plan's own extra lines, then the "more choices" when they are opened.
  const main = uniqueFeatures(options).map((o) => chosen.get(featureKey(o)) || o);
  const own = uniqueFeatures(value, typed).filter((f) => !main.some((m) => featureKey(m) === featureKey(f)));
  const shown = uniqueFeatures(main, own);
  const rest = uniqueFeatures(more).filter((f) => !shown.some((m) => featureKey(m) === featureKey(f)));
  const rows = showMore ? [...shown, ...rest] : shown;

  const isOn = (f) => chosen.has(featureKey(f));
  const toggle = (f) => {
    const k = featureKey(f);
    onChange(rows.filter((r) => (featureKey(r) === k ? !isOn(r) : isOn(r))));
  };
  const add = () => {
    const line = text.trim().replace(/\s+/g, " ");
    if (!line) return;
    const k = featureKey(line);
    const known = [...shown, ...rest].find((r) => featureKey(r) === k);
    if (!known) setTyped((t) => [...t, line]);
    if (!chosen.has(k)) onChange([...value, known || line]);
    if (known && rest.includes(known)) setShowMore(true);
    setText("");
  };

  return (
    <div className="field" data-testid={testid}>
      <label>What this plan includes</label>
      <p className="muted" style={{ fontSize: 12, margin: "-2px 0 10px", lineHeight: 1.45 }}>
        Tick the lines for this plan. Customers see the ticked lines on the plan card. They only describe the plan and do not turn anything on or off in the app.
      </p>
      <div className="nk-checklist">
        {lead && (
          <button type="button" className={`nk-check${lead.on ? " on" : ""}`} onClick={lead.onToggle} aria-pressed={!!lead.on} data-testid={`${testid}-lead`}>
            <span className="box">{lead.on && <Check size={14} />}</span>
            <span><b>{lead.text}</b>{lead.hint && <small>{lead.hint}</small>}</span>
          </button>
        )}
        {rows.map((f) => {
          const on = isOn(f);
          return (
            <button type="button" key={featureKey(f)} className={`nk-check${on ? " on" : ""}`} onClick={() => toggle(f)} aria-pressed={on} data-testid={`${testid}-opt-${slug(f)}`}>
              <span className="box">{on && <Check size={14} />}</span>
              <span><b>{f}</b></span>
            </button>
          );
        })}
      </div>
      {rest.length > 0 && (
        <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={() => setShowMore((s) => !s)} data-testid={`${testid}-more`}>
          {showMore ? <><ChevronUp size={14} /> Show fewer choices</> : <><ChevronDown size={14} /> Show {rest.length} more choice{rest.length > 1 ? "s" : ""}</>}
        </button>
      )}
      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <input className="input" style={{ flex: 1, minWidth: 0 }} value={text} maxLength={80} placeholder="Add your own line" aria-label="Add your own line"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          data-testid={`${testid}-new`} />
        <button type="button" className="btn btn-ghost" style={{ flex: "0 0 auto" }} onClick={add} disabled={!text.trim()} data-testid={`${testid}-add`}><Plus size={16} /> Add</button>
      </div>
    </div>
  );
}
