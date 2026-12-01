// The wallet ledger as a table on a wide screen and as stacked rows on a phone.
import { inr, signed, dt, ENTRY_LABEL } from "@/lib/money";

export default function LedgerTable({ items, empty = "No entries yet." }) {
  if (!items) return <div className="spinner" />;
  if (items.length === 0) return <p className="muted" style={{ padding: "14px 4px" }} data-testid="ledger-empty">{empty}</p>;
  return (
    <div className="nk-ledger" data-testid="ledger">
      {items.map((e) => {
        const ref = e.ref || {};
        const bits = [e.note, ref.serial_no, e.reference_no && `Ref ${e.reference_no}`].filter(Boolean);
        return (
          <div className="nk-ledger-row" key={e.id} data-testid={`ledger-${e.id}`}>
            <div className="what">
              <b>{ENTRY_LABEL[e.type] || e.type}</b>
              <small>{bits.join(" · ") || "—"}</small>
              <small>{dt(e.created_at)}{e.actor_name && e.actor_role !== "system" ? ` · ${e.actor_name}` : ""}</small>
            </div>
            <div className="amt">
              <b style={{ color: e.amount_paise < 0 ? "var(--danger)" : "var(--ok)" }}>{signed(e.amount_paise)}</b>
              <small>Balance {inr(e.balance_after_paise)}</small>
            </div>
          </div>
        );
      })}
    </div>
  );
}
