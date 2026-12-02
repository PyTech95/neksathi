import { useEffect, useRef, useState } from "react";

// A bar fixed above the bottom menu (Buy a QR total, Checkout Pay). It leaves
// exactly its own height of empty space at the end of the page, so the last
// item can always scroll fully above it, on every phone size.
export default function StickyBar({ children, style, testid }) {
  const ref = useRef(null);
  const [h, setH] = useState(96);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const set = () => setH(Math.ceil(el.getBoundingClientRect().height));
    set();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(set) : null;
    if (ro) ro.observe(el);
    window.addEventListener("resize", set);
    return () => { if (ro) ro.disconnect(); window.removeEventListener("resize", set); };
  }, []);
  return (
    <>
      <div style={{ height: h + 12, flex: "0 0 auto" }} aria-hidden="true" />
      <div ref={ref} className="ns-cartbar" style={style} data-testid={testid}>
        <div className="ns-cartbar-in">{children}</div>
      </div>
    </>
  );
}
