// One part of a long page behind its own row: tap the row to open it, tap it
// again to close it. Used on Safety and Family, which had every part open and
// were very long on a phone.
//
// The part stays alive while it is closed, so a running timer, a live share or
// a recording goes on. A part that has something running says so with
// useFoldActive(true): its row then shows "On" and opens by itself.
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useT } from "@/lib/i18n";
import ItemArt from "@/components/ItemArt";

const Ctx = createContext(null);

// Inside a <Fold>: tell the row that this part is doing something right now.
// Outside a <Fold> it does nothing, so a card can be used on its own too.
export function useFoldActive(on) {
  const tell = useContext(Ctx);
  useEffect(() => {
    if (!tell) return undefined;
    tell(!!on);
    return () => tell(false);
  }, [tell, on]);
}

// What the person opened is remembered while the app stays open, so coming back
// to the page shows it the way they left it.
const KEY = "ns_folds";
const remembered = () => { try { return JSON.parse(sessionStorage.getItem(KEY) || "{}") || {}; } catch { return {}; } };
const remember = (id, open) => { try { const all = remembered(); all[id] = open; sessionStorage.setItem(KEY, JSON.stringify(all)); } catch { /* private window: fine */ } };

// id: unique on the page. open: start open (and open again whenever it turns true:
// for something the person must see, like an SOS that is still active).
// art: the name of a drawing (components/ItemArt.jsx) shown instead of `icon`.
export default function Fold({ id, icon, art, title, sub, badge, open: wanted = false, children }) {
  const { t } = useT();
  const [open, setOpen] = useState(() => { const was = remembered()[id]; return typeof was === "boolean" ? was : !!wanted; });
  const [active, setActive] = useState(false);
  const tell = useCallback((on) => setActive(on), []);

  useEffect(() => { if (active || wanted) setOpen(true); }, [active, wanted]);
  // a map inside measured itself while hidden: let it measure again
  useEffect(() => {
    if (!open) return undefined;
    const id2 = requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    return () => cancelAnimationFrame(id2);
  }, [open]);

  const toggle = () => { const next = !open; setOpen(next); remember(id, next); };

  return (
    <section className={`fold${open ? " fold-open" : ""}`} data-testid={`fold-${id}`}>
      <button type="button" className="glass fold-row" onClick={toggle} aria-expanded={open} aria-controls={`fold-body-${id}`} data-testid={`fold-btn-${id}`}>
        {art ? <ItemArt name={art} size={44} /> : icon && <span className="fold-ico" aria-hidden="true">{icon}</span>}
        <span className="fold-txt"><b>{title}</b>{sub && <span className="muted">{sub}</span>}</span>
        {active && <span className="pill pill-ok fold-pill" data-testid={`fold-on-${id}`}>{t("fold.on")}</span>}
        {badge}
        <ChevronDown size={20} className="muted fold-chev" aria-hidden="true" />
      </button>
      <div className="fold-body" id={`fold-body-${id}`} hidden={!open}>
        <Ctx.Provider value={tell}>{children}</Ctx.Provider>
      </div>
    </section>
  );
}

// A row that looks like a Fold row but goes to another page.
export function FoldLink({ to, art, title, sub, testid }) {
  return (
    <Link to={to} className="glass fold-row fold-link" data-testid={testid}>
      {art && <ItemArt name={art} size={44} />}
      <span className="fold-txt"><b>{title}</b>{sub && <span className="muted">{sub}</span>}</span>
      <ChevronRight size={20} className="muted" aria-hidden="true" />
    </Link>
  );
}
