// The app's own little pictures: one for every kind of thing a customer can
// protect (car shapes, bike, scooter, truck, tractor, phone, laptop, child,
// elder, emergency ID, pet, bag, luggage, keys, doorbell, staff ID) and for the
// safety services. Drawn here as plain SVG, so they are sharp at any size, work
// offline and need no image files. A vehicle is painted in the colour the
// customer chose. They are simple drawings of a shape, not of a maker's model.
import { lookOfItem, artOfProduct, shade, lightness } from "@/lib/vehicleLook";

const GLASS = "#cfe7fb";
const TYRE = "var(--art-tyre, #343846)";
const INK = "var(--art-ink, #2c2f3c)";
const RIM = "#dfe3ea";
const HUB = "#8b91a1";
const STEEL = "#aab0bd";
const LAMP = "#ffd866";
const TAIL = "#ff5a6b";
const SKIN = "#f5c7a1";

function paintSet(paint, fallback) {
  const body = paint || fallback;
  const l = lightness(body);
  return {
    body,
    low: l < 0.25 ? shade(body, 0.2) : shade(body, -0.17),
    edge: l > 0.8 ? "#a3a9b8" : l < 0.25 ? "#737a8e" : shade(body, -0.34),
  };
}

const Wheel = ({ cx, cy, r = 6.4 }) => (
  <g>
    <circle cx={cx} cy={cy} r={r} fill={TYRE} />
    <circle cx={cx} cy={cy} r={r * 0.56} fill={RIM} />
    <circle cx={cx} cy={cy} r={r * 0.2} fill={HUB} />
  </g>
);
const Ground = ({ y = 53.6, w = 26, cx = 32 }) => <ellipse cx={cx} cy={y} rx={w} ry="2.3" fill="#000" opacity=".12" />;

// ---------------------------------------------------------------- vehicles
function Hatch({ paint }) {
  const c = paintSet(paint, "#d6263f");
  return (
    <>
      <Ground />
      <path d="M7 46V37.5Q7 33.5 10 31.5L15.5 23Q17 21 19.5 21H35Q37.8 21 39.6 23.2L46 31.4 53 32.6Q57.5 33.6 57.5 38.4V46Z" fill={c.body} stroke={c.edge} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M7.6 41H56.9V45.4H7.6Z" fill={c.low} />
      <path d="M18.6 24H27V31H13.6Z" fill={GLASS} />
      <path d="M29.4 24H35Q36.4 24 37.3 25.1L42 31H29.4Z" fill={GLASS} />
      <path d="M28.2 31.8V40.6" stroke={c.edge} strokeWidth=".9" opacity=".75" />
      <rect x="31" y="34.2" width="3.8" height="1.4" rx=".7" fill={c.edge} />
      <rect x="53.7" y="35" width="3.2" height="2.6" rx="1" fill={LAMP} />
      <rect x="7.5" y="35.2" width="2.2" height="3.6" rx=".9" fill={TAIL} />
      <Wheel cx={19} cy={46.2} /><Wheel cx={46} cy={46.2} />
    </>
  );
}

function Sedan({ paint }) {
  const c = paintSet(paint, "#d6263f");
  return (
    <>
      <Ground w={28} />
      <path d="M4.5 46V40Q4.5 36.4 8.4 35.8L15.6 34.6 21.4 26.2Q22.8 24.2 25.3 24.2H37.2Q39.7 24.2 41.2 26.1L47.2 34.2 56 35.6Q60 36.4 60 40.4V46Z" fill={c.body} stroke={c.edge} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M5.1 41.6H59.4V45.4H5.1Z" fill={c.low} />
      <path d="M24 27H30.4V33.8H19.2Z" fill={GLASS} />
      <path d="M32.6 27H37Q38.3 27 39.1 28L43.4 33.8H32.6Z" fill={GLASS} />
      <path d="M31.5 34.6V41.2" stroke={c.edge} strokeWidth=".9" opacity=".75" />
      <rect x="34" y="36.6" width="3.8" height="1.4" rx=".7" fill={c.edge} />
      <rect x="56.3" y="37" width="3.1" height="2.4" rx="1" fill={LAMP} />
      <rect x="5" y="37.2" width="2.2" height="3" rx=".9" fill={TAIL} />
      <Wheel cx={16.5} cy={46.2} r={6.2} /><Wheel cx={48} cy={46.2} r={6.2} />
    </>
  );
}

function Suv({ paint }) {
  const c = paintSet(paint, "#d6263f");
  return (
    <>
      <Ground w={28} y={54} />
      <path d="M17 16.4V17.8M34 16.4V17.8" stroke={c.edge} strokeWidth="1.4" />
      <rect x="14.4" y="14.6" width="22.4" height="1.9" rx=".95" fill={c.edge} />
      <path d="M5 45V31Q5 28 8 27.6L11.4 19.6Q12.3 17.6 14.6 17.6H37Q39.6 17.6 41.1 19.7L46.4 27.6 55 29Q59.4 29.8 59.4 34.2V45Z" fill={c.body} stroke={c.edge} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M5.6 39.4H58.8V44.4H5.6Z" fill="#454a5c" />
      <path d="M14 20.6H22V27.4H11.2Z" fill={GLASS} />
      <path d="M24 20.6H31V27.4H24Z" fill={GLASS} />
      <path d="M33 20.6H37Q38.3 20.6 39 21.6L42.9 27.4H33Z" fill={GLASS} />
      <path d="M23 28.2V39M32 28.2V39" stroke={c.edge} strokeWidth=".9" opacity=".75" />
      <rect x="25.4" y="30.6" width="3.6" height="1.4" rx=".7" fill={c.edge} /><rect x="34.4" y="30.6" width="3.6" height="1.4" rx=".7" fill={c.edge} />
      <rect x="55.5" y="30.8" width="3.3" height="2.8" rx="1" fill={LAMP} />
      <rect x="5.5" y="29.6" width="2.2" height="4.2" rx=".9" fill={TAIL} />
      <Wheel cx={17} cy={45.8} r={7.5} /><Wheel cx={47} cy={45.8} r={7.5} />
    </>
  );
}

function Muv({ paint }) {
  const c = paintSet(paint, "#d6263f");
  return (
    <>
      <Ground w={28} />
      <path d="M4.5 46V26Q4.5 21.6 9 21.6H40Q43 21.6 44.9 23.9L51.6 32 56.4 33.2Q60 34.2 60 38V46Z" fill={c.body} stroke={c.edge} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M5.1 41.4H59.4V45.4H5.1Z" fill={c.low} />
      <path d="M8.6 24.6H17.4V31.6H8.6Z" fill={GLASS} />
      <path d="M19.6 24.6H29.4V31.6H19.6Z" fill={GLASS} />
      <path d="M31.6 24.6H40Q41.3 24.6 42.1 25.6L47 31.6H31.6Z" fill={GLASS} />
      <path d="M18.5 32.4V40.8M30.5 32.4V40.8" stroke={c.edge} strokeWidth=".9" opacity=".75" />
      <rect x="21.6" y="34.4" width="3.8" height="1.4" rx=".7" fill={c.edge} /><rect x="33.4" y="34.4" width="3.8" height="1.4" rx=".7" fill={c.edge} />
      <rect x="56.3" y="35" width="3.1" height="2.4" rx="1" fill={LAMP} />
      <rect x="5" y="27.4" width="2.2" height="5.4" rx=".9" fill={TAIL} />
      <Wheel cx={15.5} cy={46.2} r={6.2} /><Wheel cx={48} cy={46.2} r={6.2} />
    </>
  );
}

function Pickup({ paint }) {
  const c = paintSet(paint, "#d6263f");
  return (
    <>
      <Ground w={28} />
      <path d="M4.5 45.6V33.6H29.4V24.6Q29.4 22.4 31.6 22.4H41.6Q44 22.4 45.4 24.4L50.8 32.4 56.2 33.6Q60 34.6 60 38.4V45.6Z" fill={c.body} stroke={c.edge} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M5.1 41H59.4V45H5.1Z" fill={c.low} />
      <rect x="3.9" y="32.4" width="26.1" height="2.4" rx="1" fill={c.edge} />
      <path d="M12.6 35.6V40.2M21.2 35.6V40.2" stroke={c.edge} strokeWidth=".9" opacity=".6" />
      <path d="M32.6 25.4H41.2Q42.4 25.4 43.1 26.4L47.2 32.2H32.6Z" fill={GLASS} />
      <path d="M31.4 33V40.4" stroke={c.edge} strokeWidth=".9" opacity=".75" />
      <rect x="34.4" y="35" width="3.8" height="1.4" rx=".7" fill={c.edge} />
      <rect x="56.3" y="35.4" width="3.1" height="2.4" rx="1" fill={LAMP} />
      <rect x="5" y="35.6" width="2.2" height="3.4" rx=".9" fill={TAIL} />
      <Wheel cx={15.5} cy={46} r={6.6} /><Wheel cx={47.5} cy={46} r={6.6} />
    </>
  );
}

function Truck({ paint }) {
  const c = paintSet(paint, "#f0812a");
  return (
    <>
      <Ground w={28} y={54.4} />
      <rect x="3.5" y="15.5" width="35" height="28.5" rx="2.4" fill="#eef0f5" stroke={STEEL} strokeWidth="1.2" />
      <path d="M4.2 31.6H37.8V36.4H4.2Z" fill={c.body} />
      <path d="M12.2 17.4V30.4M21 17.4V30.4M29.8 17.4V30.4" stroke="#cfd4de" strokeWidth="1.2" />
      <path d="M40.5 44V27Q40.5 24.6 43 24.6H50Q52.2 24.6 53.5 26.5L58.4 33.6Q60.4 34.8 60.4 37.6V44Z" fill={c.body} stroke={c.edge} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M43.6 27.6H49.6Q50.6 27.6 51.2 28.5L54.6 33.6H43.6Z" fill={GLASS} />
      <rect x="45" y="36" width="3.6" height="1.4" rx=".7" fill={c.edge} />
      <rect x="3.5" y="43.2" width="57" height="2.8" rx="1.2" fill="#454a5c" />
      <rect x="57.3" y="37.2" width="2.8" height="2.6" rx="1" fill={LAMP} />
      <Wheel cx={13} cy={47.2} r={6} /><Wheel cx={26.4} cy={47.2} r={6} /><Wheel cx={50} cy={47.2} r={6} />
    </>
  );
}

function Tractor({ paint }) {
  const c = paintSet(paint, "#2e9a5b");
  return (
    <>
      <Ground w={27} y={55} />
      <rect x="44" y="15.4" width="2.6" height="12" rx="1.1" fill="#6b7186" />
      <rect x="43.2" y="13.6" width="4.2" height="2.6" rx="1.1" fill="#454a5c" />
      <path d="M12 14V32M30.4 14V28" stroke="#454a5c" strokeWidth="2.2" strokeLinecap="round" />
      <rect x="8.4" y="10.6" width="25.6" height="3.6" rx="1.8" fill="#454a5c" />
      <path d="M30.4 27.6L27 21.4" stroke="#454a5c" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="26.6" cy="20.8" r="2" fill="none" stroke="#454a5c" strokeWidth="1.5" />
      <rect x="14" y="24.4" width="8.6" height="5" rx="1.8" fill={INK} />
      <path d="M24 27H52Q55.4 27 55.4 30.4V38.4H32Q26.6 38.4 24 34Z" fill={c.body} stroke={c.edge} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M36 30.4H49.4" stroke={c.edge} strokeWidth="1.3" strokeLinecap="round" opacity=".7" />
      <rect x="52.2" y="29.4" width="2.6" height="6.4" rx="1" fill={c.low} />
      <circle cx="55.6" cy="31.4" r="1.5" fill={LAMP} />
      <path d="M6.2 38A14.4 14.4 0 0 1 33.6 36" fill="none" stroke={c.body} strokeWidth="3.4" strokeLinecap="round" />
      <circle cx="20" cy="42" r="12.4" fill={TYRE} />
      <circle cx="20" cy="42" r="6.6" fill="#f2c21f" />
      <circle cx="20" cy="42" r="2.3" fill="#a9800a" />
      <circle cx="50" cy="48" r="6.6" fill={TYRE} />
      <circle cx="50" cy="48" r="3.3" fill="#f2c21f" />
      <circle cx="50" cy="48" r="1.2" fill="#a9800a" />
    </>
  );
}

const SpokeWheel = ({ cx, cy, r = 8.2 }) => (
  <g>
    <circle cx={cx} cy={cy} r={r} fill="none" stroke={TYRE} strokeWidth="3.4" />
    <circle cx={cx} cy={cy} r={r - 2.4} fill="none" stroke={STEEL} strokeWidth=".9" />
    <path d={`M${cx - r + 2.6} ${cy}H${cx + r - 2.6}M${cx} ${cy - r + 2.6}V${cy + r - 2.6}M${cx - 4} ${cy - 4}L${cx + 4} ${cy + 4}M${cx - 4} ${cy + 4}L${cx + 4} ${cy - 4}`} stroke={STEEL} strokeWidth=".8" />
    <circle cx={cx} cy={cy} r="1.9" fill={HUB} />
  </g>
);

function Bike({ paint }) {
  const c = paintSet(paint, "#2f6fdd");
  return (
    <>
      <Ground w={27} y={56} />
      <SpokeWheel cx={13} cy={45.4} /><SpokeWheel cx={51} cy={45.4} />
      <path d="M13 45.4L30 40.6" stroke="#6b7186" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M51 45.4L44.2 25.6" stroke={STEEL} strokeWidth="2.4" strokeLinecap="round" />
      <path d="M41.4 31L36.4 40.4M27.6 32L27 36" stroke="#6b7186" strokeWidth="2.2" strokeLinecap="round" />
      <rect x="11.4" y="41.4" width="19" height="2.9" rx="1.45" fill="#c3c8d2" stroke="#8b91a1" strokeWidth=".6" />
      <rect x="25.6" y="34.6" width="11.8" height="8.6" rx="2.2" fill="#8b91a1" />
      <path d="M28 36.8H35M28 39H35M28 41.2H35" stroke="#6b7186" strokeWidth=".9" />
      <path d="M4.6 40.6A9.8 9.8 0 0 1 20.4 38" fill="none" stroke={c.body} strokeWidth="2.8" strokeLinecap="round" />
      <path d="M8.6 30.4H15.4L16.6 32.8H9.4Z" fill={c.body} stroke={c.edge} strokeWidth=".9" strokeLinejoin="round" />
      <rect x="7.2" y="30.2" width="1.9" height="2.4" rx=".8" fill={TAIL} />
      <path d="M14.6 28.2H27.2L27.8 32.2Q21 34 15.6 31.8Z" fill={INK} />
      <path d="M27 27Q33.2 23.2 40.6 26.2L42.2 31Q35 34.2 27.6 32.2Z" fill={c.body} stroke={c.edge} strokeWidth="1.1" strokeLinejoin="round" />
      <path d="M42.6 39.6A9.6 9.6 0 0 1 56.6 37.4" fill="none" stroke={c.body} strokeWidth="2.8" strokeLinecap="round" />
      <path d="M41 23.4L46.8 22.2" stroke={INK} strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="47.6" cy="27.4" r="2.8" fill={LAMP} stroke={c.edge} strokeWidth=".9" />
    </>
  );
}

function Scooter({ paint }) {
  const c = paintSet(paint, "#12a39a");
  return (
    <>
      <Ground w={26} y={55.6} />
      <path d="M46.2 19.8L47.6 15.4" stroke="#6b7186" strokeWidth="1.3" strokeLinecap="round" />
      <ellipse cx="48.2" cy="14.4" rx="2" ry="1.5" fill="#6b7186" />
      <path d="M5.4 43.4Q5.6 33 16 32.4H30.4L32.4 43.8Z" fill={c.body} stroke={c.edge} strokeWidth="1.2" strokeLinejoin="round" />
      <rect x="9.4" y="28.4" width="20.6" height="4.6" rx="2.3" fill={INK} />
      <rect x="30.6" y="40.8" width="14.4" height="3.4" rx="1.2" fill={c.low} stroke={c.edge} strokeWidth=".8" />
      <path d="M43.6 44.2L41.6 25.6Q41.4 22.8 44 22.8H46Q48.4 22.8 48.8 25.2L51.6 41Q49 42.4 47.8 44.2Z" fill={c.body} stroke={c.edge} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M45 22.8L44.6 20.4" stroke="#6b7186" strokeWidth="2" strokeLinecap="round" />
      <path d="M40.4 20.8L48.6 19.6" stroke={INK} strokeWidth="2.4" strokeLinecap="round" />
      <ellipse cx="47.9" cy="27" rx="1.6" ry="2.3" fill={LAMP} />
      <rect x="4.6" y="36" width="1.9" height="3.2" rx=".8" fill={TAIL} />
      <Wheel cx={14.6} cy={48} r={6.2} /><Wheel cx={50} cy={48} r={6.2} />
      <path d="M43.6 43.4Q50 37.2 56.8 43.6" fill="none" stroke={c.body} strokeWidth="2.8" strokeLinecap="round" />
    </>
  );
}

// ------------------------------------------------------------------ things
const Phone = () => (
  <g transform="rotate(-7 32 32)">
    <rect x="19" y="5" width="26" height="54" rx="6.4" fill="#23263a" stroke="#666d8a" strokeWidth="1.2" />
    <rect x="21.6" y="8.2" width="20.8" height="47.6" rx="3.8" fill="#2f6fdd" />
    <path d="M21.6 34Q32 26 42.4 33V52Q42.4 55.8 38.6 55.8H25.4Q21.6 55.8 21.6 52Z" fill="#5b93f0" />
    <rect x="28" y="9.6" width="8" height="2.2" rx="1.1" fill="#23263a" />
    <rect x="24.6" y="16" width="6" height="6" rx="1.7" fill="#fff" /><rect x="33.4" y="16" width="6" height="6" rx="1.7" fill="#ffd866" />
    <rect x="24.6" y="25" width="6" height="6" rx="1.7" fill="#ff7a8c" /><rect x="33.4" y="25" width="6" height="6" rx="1.7" fill="#5fe0a0" />
    <rect x="27.6" y="51.6" width="8.8" height="1.6" rx=".8" fill="#fff" opacity=".85" />
  </g>
);

const Laptop = () => (
  <>
    <Ground y={52.6} w={27} />
    <rect x="10.6" y="11.6" width="42.8" height="30" rx="3.2" fill="#23263a" stroke="#666d8a" strokeWidth="1.2" />
    <rect x="13.4" y="14.4" width="37.2" height="24.4" rx="1.6" fill="#2f6fdd" />
    <path d="M13.4 30Q30 20 50.6 31V37.2Q50.6 38.8 49 38.8H15Q13.4 38.8 13.4 37.2Z" fill="#5b93f0" />
    <rect x="17" y="18" width="14" height="9.4" rx="1.6" fill="#fff" opacity=".95" />
    <rect x="18.8" y="20" width="6" height="1.6" rx=".8" fill="#2f6fdd" /><rect x="18.8" y="23" width="9.6" height="1.6" rx=".8" fill="#aab0bd" />
    <rect x="34" y="18" width="13" height="2.2" rx="1.1" fill="#fff" opacity=".85" /><rect x="34" y="22" width="9" height="2.2" rx="1.1" fill="#fff" opacity=".6" />
    <path d="M4.6 43.4H59.4L56.8 49Q56.2 50.4 54.6 50.4H9.4Q7.8 50.4 7.2 49Z" fill="#cdd2dc" stroke="#8b91a1" strokeWidth="1" strokeLinejoin="round" />
    <rect x="26.6" y="43.4" width="10.8" height="2.2" rx="1.1" fill="#8b91a1" />
  </>
);

const Kid = () => (
  <>
    <rect x="13.6" y="35" width="36.8" height="21" rx="9" fill="#e23b4e" />
    <path d="M18 60V47Q18 38.6 27 38.6H37Q46 38.6 46 47V60Z" fill="#4a90e2" />
    <path d="M27.6 38.6L32 44.4 36.4 38.6Z" fill="#fff" />
    <path d="M23.8 39.4V54M40.2 39.4V54" stroke="#b81c33" strokeWidth="3.4" strokeLinecap="round" />
    <rect x="28.8" y="32" width="6.4" height="7.4" rx="2" fill="#e9b182" />
    <circle cx="32" cy="21.6" r="12.4" fill={SKIN} />
    <path d="M19.4 22.6Q18.4 8.6 32 8.6Q45.6 8.6 44.6 22.6Q41.6 16 37 15.4Q30 18.4 23.4 15.8Q20.6 18.4 19.4 22.6Z" fill="#4a2f1d" />
    <circle cx="27.4" cy="23.6" r="1.6" fill="#2c2f3c" /><circle cx="36.6" cy="23.6" r="1.6" fill="#2c2f3c" />
    <circle cx="24.2" cy="27.6" r="2" fill="#f29a86" opacity=".65" /><circle cx="39.8" cy="27.6" r="2" fill="#f29a86" opacity=".65" />
    <path d="M27.8 28.2Q32 32 36.2 28.2" fill="none" stroke="#b5553c" strokeWidth="1.7" strokeLinecap="round" />
  </>
);

const Patient = () => (
  <>
    <path d="M14 60V48Q14 39 24 39H40Q50 39 50 48V60Z" fill="#2e9a5b" />
    <path d="M27.4 39L32 45.4 36.6 39Z" fill="#fff" />
    <rect x="28.8" y="32.4" width="6.4" height="7.4" rx="2" fill="#dba77c" />
    <circle cx="32" cy="22" r="12.4" fill="#f0c19b" />
    <path d="M19.4 24Q17.6 9.6 32 9Q46.4 9.6 44.6 24Q43.4 17.4 38.6 15.4Q32 13 25.4 15.4Q20.6 17.4 19.4 24Z" fill="#e9ebf1" />
    <circle cx="27.2" cy="24" r="3.5" fill="#fff" opacity=".5" stroke="#454a5c" strokeWidth="1.3" />
    <circle cx="36.8" cy="24" r="3.5" fill="#fff" opacity=".5" stroke="#454a5c" strokeWidth="1.3" />
    <path d="M30.7 24H33.3" stroke="#454a5c" strokeWidth="1.3" />
    <path d="M28.6 30Q32 32.6 35.4 30" fill="none" stroke="#a5553c" strokeWidth="1.6" strokeLinecap="round" />
    <circle cx="48.6" cy="46.6" r="9.4" fill="#fff" />
    <circle cx="48.6" cy="46.6" r="7.8" fill="#e23b4e" />
    <path d="M48.6 51L44.6 46.9Q43 44.8 44.7 43.2Q46.5 41.8 48.6 44.2Q50.7 41.8 52.5 43.2Q54.2 44.8 52.6 46.9Z" fill="#fff" />
  </>
);

const Person = () => (
  <>
    <rect x="5.6" y="12.6" width="52.8" height="39" rx="5.6" fill="#fff" stroke={STEEL} strokeWidth="1.2" />
    <path d="M5.6 18.2Q5.6 12.6 11.2 12.6H52.8Q58.4 12.6 58.4 18.2V22.6H5.6Z" fill="#e23b4e" />
    <rect x="11" y="16.2" width="15" height="2.8" rx="1.4" fill="#fff" opacity=".92" />
    <rect x="10.6" y="26.6" width="16.6" height="19.6" rx="3.2" fill="#dfe6f5" />
    <circle cx="18.9" cy="33.2" r="4.1" fill="#5b7bd1" />
    <path d="M11.8 46.2Q11.8 38.8 18.9 38.8Q26 38.8 26 46.2Z" fill="#5b7bd1" />
    <rect x="31" y="27.6" width="21.6" height="2.8" rx="1.4" fill="#454a5c" />
    <rect x="31" y="33.2" width="14.6" height="2.3" rx="1.15" fill={STEEL} />
    <rect x="31" y="37.8" width="10" height="2.3" rx="1.15" fill={STEEL} />
    <circle cx="50" cy="42.6" r="6.4" fill="#e23b4e" />
    <path d="M50 39V46.2M46.4 42.6H53.6" stroke="#fff" strokeWidth="2.3" strokeLinecap="round" />
  </>
);

const Staff = () => (
  <>
    <path d="M21.6 3.6L31 21.6M42.4 3.6L33 21.6" stroke="#2f6fdd" strokeWidth="3.6" strokeLinecap="round" />
    <rect x="28.4" y="18.6" width="7.2" height="6.4" rx="1.8" fill="#8b91a1" />
    <rect x="15.6" y="23.6" width="32.8" height="37" rx="5.4" fill="#fff" stroke={STEEL} strokeWidth="1.2" />
    <path d="M15.6 29Q15.6 23.6 21 23.6H43Q48.4 23.6 48.4 29V32.4H15.6Z" fill="#2f6fdd" />
    <circle cx="32" cy="40.4" r="4.8" fill="#f0b98f" />
    <path d="M24 52.6Q24 46 32 46Q40 46 40 52.6Z" fill="#454a5c" />
    <rect x="23" y="54.6" width="18" height="2.3" rx="1.15" fill={STEEL} />
  </>
);

const Pet = () => (
  <>
    <path d="M15 16.4Q8.4 19.6 10 31.4Q11.2 38.4 18 36.4L21.6 21Z" fill="#8a5a2b" />
    <path d="M49 16.4Q55.6 19.6 54 31.4Q52.8 38.4 46 36.4L42.4 21Z" fill="#8a5a2b" />
    <path d="M16.6 28Q16.6 11.6 32 11.6Q47.4 11.6 47.4 28Q47.4 44.4 32 46.6Q16.6 44.4 16.6 28Z" fill="#d79a54" />
    <path d="M29.2 12Q32 25 34.8 12Z" fill="#f6e3c5" />
    <ellipse cx="32" cy="36.4" rx="10" ry="8.4" fill="#f6e3c5" />
    <circle cx="25.2" cy="26" r="2.4" fill="#2c2f3c" /><circle cx="38.8" cy="26" r="2.4" fill="#2c2f3c" />
    <circle cx="25.9" cy="25.2" r=".8" fill="#fff" /><circle cx="39.5" cy="25.2" r=".8" fill="#fff" />
    <path d="M28.4 31.6Q32 29.4 35.6 31.6Q35.2 35.4 32 36Q28.8 35.4 28.4 31.6Z" fill="#2c2f3c" />
    <path d="M30 40.4Q32 46 34 40.4Z" fill="#f2798f" />
    <path d="M32 36V38.6M32 38.6Q29.6 41.2 27.2 39.2M32 38.6Q34.4 41.2 36.8 39.2" fill="none" stroke="#2c2f3c" strokeWidth="1.3" strokeLinecap="round" />
    <path d="M20.6 46Q32 52.6 43.4 46L44 50.4Q32 57.4 20 50.4Z" fill="#e23b4e" />
    <circle cx="32" cy="56.4" r="3.8" fill="#f2c21f" stroke="#c99a12" strokeWidth=".9" />
  </>
);

const Bag = () => (
  <>
    <path d="M24 14.6Q24 6 32 6Q40 6 40 14.6" fill="none" stroke="#4a2fa8" strokeWidth="3.2" strokeLinecap="round" />
    <rect x="8.6" y="29" width="5.4" height="17" rx="2.7" fill="#5b33b0" /><rect x="50" y="29" width="5.4" height="17" rx="2.7" fill="#5b33b0" />
    <path d="M12.6 26.6Q12.6 13 26 13H38Q51.4 13 51.4 26.6V50.4Q51.4 57.6 44.2 57.6H19.8Q12.6 57.6 12.6 50.4Z" fill="#7b4bd1" />
    <path d="M12.6 29.6H51.4" stroke="#5b33b0" strokeWidth="1.5" />
    <rect x="19" y="35" width="26" height="16.6" rx="4.8" fill="#9a73e6" />
    <path d="M19 40.2H45" stroke="#5b33b0" strokeWidth="1.3" />
    <rect x="30.4" y="27.4" width="3.2" height="5" rx="1.3" fill="#f2c21f" />
    <rect x="24.6" y="17.6" width="14.8" height="5" rx="2.5" fill="#9a73e6" />
  </>
);

const Luggage = () => (
  <>
    <path d="M24 15.6V7.6Q24 5.4 26.2 5.4H37.8Q40 5.4 40 7.6V15.6" fill="none" stroke="#8b91a1" strokeWidth="2.8" strokeLinejoin="round" />
    <rect x="12.6" y="14.6" width="38.8" height="39" rx="6.4" fill="#12a39a" />
    <path d="M22 19.4V48.8M32 19.4V48.8M42 19.4V48.8" stroke="#0c7f78" strokeWidth="2.2" strokeLinecap="round" />
    <path d="M12.6 31H51.4V35.6H12.6Z" fill="#0c7f78" opacity=".5" />
    <rect x="42.4" y="20.4" width="7" height="10.4" rx="1.8" fill="#f2c21f" stroke="#c99a12" strokeWidth=".8" />
    <circle cx="45.9" cy="23" r="1.1" fill="#fff" />
    <circle cx="20.6" cy="56.6" r="3.2" fill={TYRE} /><circle cx="43.4" cy="56.6" r="3.2" fill={TYRE} />
  </>
);

const Keys = () => (
  <>
    <circle cx="21" cy="17.6" r="9.4" fill="none" stroke="#9aa1b1" strokeWidth="2.8" />
    <g transform="rotate(-16 13 38)">
      <rect x="6.6" y="27" width="13" height="19" rx="3.8" fill="#e23b4e" />
      <circle cx="13.1" cy="31" r="1.6" fill="#fff" />
      <rect x="9.6" y="36" width="7" height="2" rx="1" fill="#fff" opacity=".85" /><rect x="9.6" y="40" width="5" height="2" rx="1" fill="#fff" opacity=".6" />
    </g>
    <g transform="rotate(42 30 27)">
      <path fillRule="evenodd" d="M30 18.4a8.6 8.6 0 1 0 .01 0ZM27.4 24.2a2.8 2.8 0 1 0 .01 0Z" fill="#f2b632" stroke="#c98d12" strokeWidth="1.1" />
      <path d="M37.6 24.4H62L65 27 62 29.6H58.4V33.6H54.8V29.6H51.6V32.6H48.2V29.6H37.6Z" fill="#f2b632" stroke="#c98d12" strokeWidth="1.1" strokeLinejoin="round" />
    </g>
  </>
);

const Door = () => (
  <>
    <rect x="9.6" y="5.6" width="32" height="53" rx="3.4" fill="#8a5a3c" />
    <rect x="12.8" y="8.8" width="25.6" height="49.8" rx="1.8" fill="#b9783f" />
    <rect x="16.4" y="12.8" width="18.4" height="16.6" rx="1.8" fill="#a2642f" /><rect x="16.4" y="33.4" width="18.4" height="20" rx="1.8" fill="#a2642f" />
    <circle cx="35" cy="31.4" r="2" fill="#f2c21f" />
    <rect x="45.6" y="21" width="11.6" height="21" rx="3.8" fill="#fff" stroke={STEEL} strokeWidth="1.1" />
    <circle cx="51.4" cy="27.6" r="2.5" fill="#23263a" /><circle cx="51.4" cy="27.6" r=".9" fill="#5b93f0" />
    <circle cx="51.4" cy="35.6" r="3" fill="#2f6fdd" /><circle cx="51.4" cy="35.6" r="1.3" fill="#fff" />
    <path d="M57.6 11.4Q61.2 14.6 60.6 19M54 13.2Q56.4 15.2 56 18" fill="none" stroke="#2f6fdd" strokeWidth="1.8" strokeLinecap="round" />
  </>
);

const TagArt = () => (
  <>
    <path d="M12 30Q3 24 7.4 12.6" fill="none" stroke="#8b91a1" strokeWidth="1.8" strokeLinecap="round" />
    <g transform="rotate(-12 32 34)">
      <path d="M8 34L20.6 17.6H50.4Q54.6 17.6 54.6 21.8V46.2Q54.6 50.4 50.4 50.4H20.6Z" fill="#f2c21f" stroke="#c99a12" strokeWidth="1.2" strokeLinejoin="round" />
      <circle cx="19" cy="34" r="3" fill="#fff" stroke="#c99a12" strokeWidth="1" />
      <rect x="28.4" y="23.6" width="8.6" height="8.6" rx="1.4" fill="#2c2f3c" /><rect x="30.9" y="26.1" width="3.6" height="3.6" rx=".6" fill="#f2c21f" />
      <rect x="40.4" y="23.6" width="8.6" height="8.6" rx="1.4" fill="#2c2f3c" /><rect x="42.9" y="26.1" width="3.6" height="3.6" rx=".6" fill="#f2c21f" />
      <rect x="28.4" y="35.6" width="8.6" height="8.6" rx="1.4" fill="#2c2f3c" /><rect x="30.9" y="38.1" width="3.6" height="3.6" rx=".6" fill="#f2c21f" />
      <rect x="40.4" y="35.6" width="3.6" height="3.6" rx=".7" fill="#2c2f3c" /><rect x="45.4" y="40.6" width="3.6" height="3.6" rx=".7" fill="#2c2f3c" />
    </g>
  </>
);

// ---------------------------------------------------------- safety services
const SvcTheft = () => (
  <>
    <rect x="13.6" y="5.6" width="24.8" height="47" rx="5.8" fill="#23263a" stroke="#666d8a" strokeWidth="1.2" />
    <rect x="16.2" y="8.8" width="19.6" height="40.6" rx="3.4" fill="#2f6fdd" />
    <path d="M16.2 30Q26 23 35.8 29V46Q35.8 49.4 32.4 49.4H19.6Q16.2 49.4 16.2 46Z" fill="#5b93f0" />
    <rect x="22.4" y="10.2" width="7.2" height="2" rx="1" fill="#23263a" />
    <path d="M36.4 39V33.8Q36.4 27.6 42.8 27.6Q49.2 27.6 49.2 33.8V39" fill="none" stroke="#9aa1b1" strokeWidth="3.4" />
    <rect x="31.6" y="37.6" width="22.4" height="19.6" rx="4.4" fill="#f2b632" stroke="#c98d12" strokeWidth="1.2" />
    <circle cx="42.8" cy="45.6" r="2.6" fill="#5b3a06" /><rect x="41.7" y="46.4" width="2.2" height="5.4" rx="1.1" fill="#5b3a06" />
  </>
);

const SvcFamily = () => (
  <>
    <path d="M6 52V41Q6 30.6 18.6 30.6Q31.2 30.6 31.2 41V52Z" fill="#2f6fdd" />
    <circle cx="18.6" cy="19.6" r="7.6" fill="#f0b98f" />
    <path d="M10.8 20Q10 10.6 18.6 10.6Q27.2 10.6 26.4 20Q24 15.4 18.6 15.4Q13.2 15.4 10.8 20Z" fill="#2c2f3c" />
    <path d="M32.8 52V41Q32.8 30.6 45.4 30.6Q58 30.6 58 41V52Z" fill="#e23b4e" />
    <circle cx="45.4" cy="19.6" r="7.6" fill="#f5c7a1" />
    <path d="M37 24Q35.4 10 45.4 10Q55.4 10 53.8 24Q52.6 16.4 45.4 15.6Q38.2 16.4 37 24Z" fill="#5a3320" />
    <path d="M20.6 60V53Q20.6 45 32 45Q43.4 45 43.4 53V60Z" fill="#f2b632" />
    <circle cx="32" cy="36.6" r="6.6" fill="#f7cfae" />
    <path d="M25.2 36.6Q24.8 29 32 29Q39.2 29 38.8 36.6Q36.6 32.8 32 32.8Q27.4 32.8 25.2 36.6Z" fill="#4a2f1d" />
  </>
);

const SvcZones = () => (
  <>
    <ellipse cx="32" cy="46" rx="25" ry="10.6" fill="#2e9a5b" opacity=".18" />
    <ellipse cx="32" cy="46" rx="25" ry="10.6" fill="none" stroke="#2e9a5b" strokeWidth="2.2" strokeDasharray="5.4 4" />
    <ellipse cx="32" cy="46" rx="6" ry="2.4" fill="#000" opacity=".16" />
    <path d="M32 5.6Q45 5.6 45 18.6Q45 28 32 45Q19 28 19 18.6Q19 5.6 32 5.6Z" fill="#e23b4e" />
    <path d="M32 5.6Q45 5.6 45 18.6Q45 28 32 45Z" fill="#c02539" />
    <circle cx="32" cy="18.6" r="5.6" fill="#fff" />
  </>
);

const SvcSos = () => (
  <>
    <path d="M32 4.6V11M12 12.6L16.4 17M52 12.6L47.6 17M4.6 31H11M53 31H59.4" stroke="#f2b632" strokeWidth="3.2" strokeLinecap="round" />
    <path d="M18.6 44.6V32.4Q18.6 18.6 32 18.6Q45.4 18.6 45.4 32.4V44.6Z" fill="#e23b4e" />
    <path d="M32 18.6Q45.4 18.6 45.4 32.4V44.6H32Z" fill="#c02539" />
    <path d="M24.6 40V32.6Q24.6 26 30.4 25.2" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" opacity=".6" />
    <rect x="12.6" y="44.2" width="38.8" height="9" rx="3.4" fill="#454a5c" />
    <rect x="26.6" y="47.4" width="10.8" height="2.6" rx="1.3" fill="#8b91a1" />
  </>
);

const SvcRoad = () => (
  <>
    <circle cx="32" cy="34" r="25.4" fill="#fff" stroke={STEEL} strokeWidth="1.2" />
    <path d="M12.6 39.6A20.4 20.4 0 0 1 20.6 17.4" fill="none" stroke="#2e9a5b" strokeWidth="4.8" strokeLinecap="round" />
    <path d="M25.4 14.8A20.4 20.4 0 0 1 38.6 14.8" fill="none" stroke="#f2b632" strokeWidth="4.8" strokeLinecap="round" />
    <path d="M43.4 17.4A20.4 20.4 0 0 1 51.4 39.6" fill="none" stroke="#e23b4e" strokeWidth="4.8" strokeLinecap="round" />
    <path d="M32 34L44.4 23.4" stroke="#23263a" strokeWidth="3" strokeLinecap="round" />
    <circle cx="32" cy="34" r="3.9" fill="#23263a" />
    <rect x="23.6" y="44.6" width="16.8" height="5.6" rx="2.8" fill="#e6e9f0" />
    <rect x="27" y="46.5" width="10" height="1.8" rx=".9" fill="#8b91a1" />
  </>
);

const SvcPack = () => (
  <>
    <path d="M32 5.6L52.4 12.6V30Q52.4 47.4 32 58.4Q11.6 47.4 11.6 30V12.6Z" fill="#2e9a5b" />
    <path d="M32 5.6L52.4 12.6V30Q52.4 47.4 32 58.4Z" fill="#23824b" />
    <path d="M22.4 32L29.6 39.2 42.6 24.8" fill="none" stroke="#fff" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
  </>
);

// ------------------------------------------------- tools and app sections
const QR = "#2c2f3c";
const Finder = ({ x, y, s = 14 }) => (
  <g>
    <rect x={x} y={y} width={s} height={s} rx={s * 0.19} fill={QR} />
    <rect x={x + s * 0.3} y={y + s * 0.3} width={s * 0.4} height={s * 0.4} rx={s * 0.08} fill="#fff" />
  </g>
);

const Live = () => (
  <>
    <path d="M5.6 18.6L22 12.6 42 18.6 58.4 12.6V48.4L42 54.4 22 48.4 5.6 54.4Z" fill="#dff1e6" stroke="#8fc3a4" strokeWidth="1.2" strokeLinejoin="round" />
    <path d="M22 12.6V48.4L5.6 54.4V18.6Z" fill="#cbe8d6" />
    <path d="M42 18.6L58.4 12.6V48.4L42 54.4Z" fill="#cbe8d6" />
    <path d="M13 44.6Q21 30 30 38T45.6 31.6" fill="none" stroke="#2f6fdd" strokeWidth="2.6" strokeDasharray="4.2 3.6" strokeLinecap="round" />
    <circle cx="13" cy="44.6" r="4.4" fill="#2f6fdd" stroke="#fff" strokeWidth="1.8" />
    <path d="M44 5.6Q53.4 5.6 53.4 15Q53.4 21.8 44 33.6Q34.6 21.8 34.6 15Q34.6 5.6 44 5.6Z" fill="#e23b4e" />
    <path d="M44 5.6Q53.4 5.6 53.4 15Q53.4 21.8 44 33.6Z" fill="#c02539" />
    <circle cx="44" cy="15" r="4" fill="#fff" />
  </>
);

const Scan = () => (
  <>
    <rect x="10.6" y="10.6" width="42.8" height="42.8" rx="6" fill="#fff" stroke={STEEL} strokeWidth="1" />
    <Finder x={15} y={15} /><Finder x={35} y={15} /><Finder x={15} y={35} />
    <rect x="35" y="35" width="6" height="6" rx="1.2" fill={QR} /><rect x="43" y="43" width="6" height="6" rx="1.2" fill={QR} />
    <rect x="43" y="35" width="6" height="6" rx="1.2" fill="#e23b4e" /><rect x="35" y="43" width="6" height="6" rx="1.2" fill={QR} />
    <path d="M4.6 19V10.6Q4.6 4.6 10.6 4.6H19M45 4.6H53.4Q59.4 4.6 59.4 10.6V19M59.4 45V53.4Q59.4 59.4 53.4 59.4H45M19 59.4H10.6Q4.6 59.4 4.6 53.4V45" fill="none" stroke="#2f6fdd" strokeWidth="3.6" strokeLinecap="round" />
    <rect x="3" y="30.6" width="58" height="2.8" rx="1.4" fill="#e23b4e" />
  </>
);

const Call = () => (
  <>
    <circle cx="32" cy="32" r="26.4" fill="#2e9a5b" />
    <path d="M32 5.6A26.4 26.4 0 0 1 32 58.4Z" fill="#23824b" />
    <path d="M23 15.4Q20.4 15.4 19 18Q15.6 24.6 21.6 34Q27.2 42.4 35.6 47Q42 50.4 46.2 46.6Q48.6 44.2 46.6 41.8L42 37.2Q40.2 35.6 38.2 37L35.8 38.8Q31.6 36.4 27.6 30.6L29.8 28.2Q31.4 26.4 30 24.4L26.2 17.6Q25 15.4 23 15.4Z" fill="#fff" />
    <path d="M37.4 16.6Q44.4 18.4 47 25.8M36.8 23Q40.2 24.2 41.8 27.6" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" />
  </>
);

const Docs = () => (
  <>
    <rect x="20" y="6" width="34" height="46" rx="4.8" fill="#c7d3f2" transform="rotate(9 37 29)" />
    <rect x="10.6" y="9.6" width="35" height="47" rx="4.8" fill="#fff" stroke={STEEL} strokeWidth="1.2" />
    <rect x="16.4" y="16.6" width="16" height="3.2" rx="1.6" fill="#2f6fdd" />
    <rect x="16.4" y="24.4" width="23" height="2.5" rx="1.25" fill={STEEL} /><rect x="16.4" y="30" width="19" height="2.5" rx="1.25" fill={STEEL} /><rect x="16.4" y="35.6" width="12" height="2.5" rx="1.25" fill={STEEL} />
    <circle cx="38.6" cy="46.6" r="8.4" fill="#fff" />
    <circle cx="38.6" cy="46.6" r="7" fill="#2e9a5b" />
    <path d="M35.2 46.8L37.8 49.4 42.2 44.4" fill="none" stroke="#fff" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
  </>
);

const Card = () => (
  <>
    <rect x="4.6" y="13.6" width="54.8" height="36.8" rx="6" fill="#23263a" stroke="#666d8a" strokeWidth="1" />
    <path d="M4.6 19.6Q4.6 13.6 10.6 13.6H39L25.4 50.4H10.6Q4.6 50.4 4.6 44.4Z" fill="#e23b4e" />
    <circle cx="17" cy="26.6" r="5.2" fill="#fff" />
    <rect x="10.6" y="36" width="13" height="2.6" rx="1.3" fill="#fff" opacity=".95" /><rect x="10.6" y="41" width="8.6" height="2.3" rx="1.15" fill="#fff" opacity=".7" />
    <rect x="38.6" y="23.6" width="15" height="2.7" rx="1.35" fill="#fff" opacity=".95" /><rect x="38.6" y="29.6" width="10.6" height="2.3" rx="1.15" fill="#fff" opacity=".6" /><rect x="38.6" y="35" width="13" height="2.3" rx="1.15" fill="#fff" opacity=".6" />
    <circle cx="50" cy="43.6" r="2.6" fill="#f2c21f" />
  </>
);

const Bell = () => (
  <>
    <rect x="29" y="3.6" width="6" height="7" rx="3" fill="#c98d12" />
    <path d="M32 8Q45.4 8 45.4 24V34L50.6 43.4H13.4L18.6 34V24Q18.6 8 32 8Z" fill="#f2b632" stroke="#c98d12" strokeWidth="1.2" strokeLinejoin="round" />
    <path d="M32 8.6Q44.8 8.6 44.8 24V34.2L49.6 42.8H32Z" fill="#dc9f1c" />
    <path d="M25.4 46.4Q26.6 54 32 54Q37.4 54 38.6 46.4Z" fill="#c98d12" />
    <circle cx="46.4" cy="15.6" r="7.8" fill="#e23b4e" stroke="#fff" strokeWidth="1.8" />
    <rect x="45.3" y="11" width="2.2" height="5.8" rx="1.1" fill="#fff" /><circle cx="46.4" cy="19.6" r="1.3" fill="#fff" />
  </>
);

const Community = () => (
  <>
    <path d="M14.6 38.6H23L25.8 51Q26.2 54.4 23 54.4H20Q17.8 54.4 17.4 52.4Z" fill="#6b7186" />
    <path d="M12 25.6H22.6L44.6 11.6V52.4L22.6 38.4H12Q7.6 38.4 7.6 34V30Q7.6 25.6 12 25.6Z" fill="#e23b4e" />
    <path d="M22.6 25.6L44.6 11.6V52.4L22.6 38.4Z" fill="#f0596b" />
    <rect x="43.4" y="9.6" width="5.6" height="44.8" rx="2.8" fill="#c02539" />
    <path d="M53.6 23.6Q57.8 32 53.6 40.4" fill="none" stroke="#f2b632" strokeWidth="3.2" strokeLinecap="round" />
    <path d="M58 18.6Q63.6 32 58 45.4" fill="none" stroke="#f2b632" strokeWidth="2.6" strokeLinecap="round" opacity=".7" />
  </>
);

const Box = () => (
  <>
    <path d="M32 5.6L56.4 16.6V45.4L32 58.4 7.6 45.4V16.6Z" fill="#d9a066" />
    <path d="M32 29.6L56.4 16.6V45.4L32 58.4Z" fill="#b97f45" />
    <path d="M32 29.6L7.6 16.6 32 5.6 56.4 16.6Z" fill="#ecc08d" />
    <path d="M19.8 11.2L44.4 23V32L39.4 34.6V25.6L14.8 13.4Z" fill="#f6e7cf" />
    <path d="M12.6 36L20.6 40.2V46L12.6 41.8Z" fill="#fff" opacity=".85" />
  </>
);

const ReceiptArt = () => (
  <>
    <path d="M13.6 5.6H50.4V57L45.8 53.2 41.2 57 36.6 53.2 32 57 27.4 53.2 22.8 57 18.2 53.2 13.6 57Z" fill="#fff" stroke={STEEL} strokeWidth="1.2" strokeLinejoin="round" />
    <circle cx="32" cy="20" r="8.6" fill="#2e9a5b" />
    <path d="M28.4 15.8H35.8M28.4 19H35.8M28.6 15.8Q33.6 15.8 33.6 19Q33.6 22 28.6 22L33.8 25.8" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <rect x="19.6" y="33.6" width="24.8" height="2.7" rx="1.35" fill={STEEL} /><rect x="19.6" y="39.4" width="16" height="2.7" rx="1.35" fill={STEEL} /><rect x="19.6" y="45.2" width="20.6" height="2.7" rx="1.35" fill={STEEL} />
  </>
);

const Gift = () => (
  <>
    <path d="M32 18.6Q21.6 3.6 15 9.6Q10.4 16.4 32 18.6Z" fill="#f2c21f" stroke="#c99a12" strokeWidth="1" strokeLinejoin="round" />
    <path d="M32 18.6Q42.4 3.6 49 9.6Q53.6 16.4 32 18.6Z" fill="#f2c21f" stroke="#c99a12" strokeWidth="1" strokeLinejoin="round" />
    <rect x="9" y="26.6" width="46" height="30.8" rx="4.6" fill="#e23b4e" />
    <rect x="9" y="26.6" width="46" height="6" fill="#c02539" opacity=".6" />
    <rect x="5.6" y="17.6" width="52.8" height="11.6" rx="3.6" fill="#f0596b" />
    <rect x="27.6" y="17.6" width="8.8" height="39.8" fill="#f2c21f" />
  </>
);

const Support = () => (
  <>
    <path d="M12.6 35V29.6Q12.6 9.6 32 9.6Q51.4 9.6 51.4 29.6V35" fill="none" stroke="#6b7186" strokeWidth="4.2" strokeLinecap="round" />
    <path d="M51.6 46.6Q51.6 55 40 55" fill="none" stroke="#6b7186" strokeWidth="3" strokeLinecap="round" />
    <rect x="6.6" y="29.6" width="11.6" height="17.6" rx="5.2" fill="#2f6fdd" /><rect x="45.8" y="29.6" width="11.6" height="17.6" rx="5.2" fill="#2f6fdd" />
    <rect x="31" y="51.4" width="10.6" height="7" rx="3.5" fill="#6b7186" />
    <path d="M23 22.6H41Q44.4 22.6 44.4 26V36Q44.4 39.4 41 39.4H32.6L26.6 44.4V39.4H23Q19.6 39.4 19.6 36V26Q19.6 22.6 23 22.6Z" fill="#fff" stroke={STEEL} strokeWidth="1" strokeLinejoin="round" />
    <circle cx="26.6" cy="31" r="1.9" fill="#2f6fdd" /><circle cx="32" cy="31" r="1.9" fill="#2f6fdd" /><circle cx="37.4" cy="31" r="1.9" fill="#2f6fdd" />
  </>
);

const Gear = () => (
  <>
    <g fill="#6b7186">{[0, 45, 90, 135].map((a) => <rect key={a} x="26.6" y="4.6" width="10.8" height="54.8" rx="3.2" transform={`rotate(${a} 32 32)`} />)}</g>
    <circle cx="32" cy="32" r="19.6" fill="#8b91a1" />
    <circle cx="32" cy="32" r="9.4" fill="#e9ecf2" />
    <circle cx="32" cy="32" r="4.4" fill="#6b7186" />
  </>
);

const ShopBag = () => (
  <>
    <path d="M22.6 25V17.6Q22.6 7.6 32 7.6Q41.4 7.6 41.4 17.6V25" fill="none" stroke="#6b7186" strokeWidth="3.4" strokeLinecap="round" />
    <path d="M11 21.6H53L56.8 52Q57.2 57.4 52 57.4H12Q6.8 57.4 7.2 52Z" fill="#fff" stroke={STEEL} strokeWidth="1.2" strokeLinejoin="round" />
    <path d="M11 21.6H53L53.8 28H10.2Z" fill="#f6c9d0" />
    <Finder x={21} y={32} s={9.4} /><Finder x={33.6} y={32} s={9.4} /><Finder x={21} y={44.4} s={9.4} />
    <rect x="33.6" y="44.4" width="4" height="4" rx=".8" fill="#e23b4e" /><rect x="39" y="49.8" width="4" height="4" rx=".8" fill={QR} />
  </>
);

const Sticker = () => (
  <>
    <path d="M14.6 6.6H49.4Q57.4 6.6 57.4 14.6V38.6L38.6 57.4H14.6Q6.6 57.4 6.6 49.4V14.6Q6.6 6.6 14.6 6.6Z" fill="#fff" stroke={STEEL} strokeWidth="1.2" strokeLinejoin="round" />
    <path d="M57.4 38.6L38.6 57.4V46.6Q38.6 38.6 46.6 38.6Z" fill="#e23b4e" />
    <Finder x={13.6} y={13.6} s={13} /><Finder x={32.4} y={13.6} s={13} /><Finder x={13.6} y={32.4} s={13} />
    <rect x="32.4" y="32.4" width="5.4" height="5.4" rx="1.1" fill={QR} /><rect x="40" y="29.6" width="4.6" height="4.6" rx="1" fill="#e23b4e" /><rect x="47.4" y="29.6" width="4.6" height="4.6" rx="1" fill={QR} />
  </>
);

const Wallet = () => (
  <>
    <path d="M12 21L43 9.6Q47.4 8.2 48.6 12.4L50 18Z" fill="#2e9a5b" />
    <path d="M15 21L45.6 12.6Q49 11.8 49.8 15L50.6 18.6Z" fill="#5fd08e" />
    <rect x="6.6" y="17.6" width="49.6" height="37.8" rx="6.4" fill="#8a5a3c" />
    <rect x="6.6" y="17.6" width="49.6" height="8" rx="4" fill="#6f4529" />
    <rect x="40" y="29.6" width="19.4" height="14.4" rx="4.8" fill="#6f4529" stroke="#a9744c" strokeWidth="1" />
    <circle cx="46.6" cy="36.8" r="2.8" fill="#f2c21f" />
  </>
);

const Torch = () => (
  <>
    <g transform="rotate(38 32 34)">
      <path d="M22.6 5.4L20.4 1.4M32 4.6V0M41.4 5.4L43.6 1.4" stroke="#f2b632" strokeWidth="2.8" strokeLinecap="round" />
      <path d="M21 12H43L39.6 24H24.4Z" fill="#454a5c" />
      <rect x="20" y="8.6" width="24" height="5.6" rx="2" fill="#f2c21f" />
      <rect x="24.4" y="24" width="15.2" height="32" rx="4" fill="#e23b4e" />
      <rect x="24.4" y="24" width="15.2" height="5" fill="#c02539" />
      <rect x="29.4" y="33" width="5.2" height="9" rx="2.6" fill="#fff" opacity=".9" />
    </g>
  </>
);

const Timer = () => (
  <>
    <rect x="27" y="3.6" width="10" height="5.6" rx="2.2" fill="#6b7186" />
    <rect x="30" y="8" width="4" height="5" fill="#6b7186" />
    <path d="M48.6 14.6L52.4 18.4" stroke="#6b7186" strokeWidth="3.4" strokeLinecap="round" />
    <circle cx="32" cy="35" r="23.4" fill="#2f6fdd" />
    <circle cx="32" cy="35" r="18.4" fill="#fff" />
    <path d="M32 35V16.6A18.4 18.4 0 0 1 47.9 44.2Z" fill="#cfe0fb" />
    <path d="M32 35V22.6M32 35L41 40.2" stroke="#23263a" strokeWidth="3" strokeLinecap="round" />
    <circle cx="32" cy="35" r="2.6" fill="#e23b4e" />
  </>
);

const Ring = () => (
  <>
    <path d="M10.6 14.6Q6.6 20.6 9 28M53.4 14.6Q57.4 20.6 55 28" fill="none" stroke="#2e9a5b" strokeWidth="3" strokeLinecap="round" />
    <path d="M4.6 10.6Q-1 20.6 3 31.6M59.4 10.6Q65 20.6 61 31.6" fill="none" stroke="#2e9a5b" strokeWidth="2.6" strokeLinecap="round" opacity=".6" />
    <rect x="18.6" y="4.6" width="26.8" height="54.8" rx="6.4" fill="#23263a" stroke="#666d8a" strokeWidth="1.2" />
    <rect x="21.2" y="7.8" width="21.6" height="48.4" rx="3.8" fill="#2a3350" />
    <circle cx="32" cy="22" r="6.4" fill="#f5c7a1" />
    <path d="M23.6 37Q23.6 29.6 32 29.6Q40.4 29.6 40.4 37Z" fill="#5b93f0" />
    <circle cx="26.4" cy="47.6" r="4.6" fill="#e23b4e" /><circle cx="37.6" cy="47.6" r="4.6" fill="#2e9a5b" />
    <rect x="24" y="46.7" width="4.8" height="1.8" rx=".9" fill="#fff" />
    <path d="M35.6 47.6L37 49 39.8 46" fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </>
);

const Police = () => (
  <>
    <path d="M32 5L38.4 11H51.4V30Q51.4 47.4 32 59Q12.6 47.4 12.6 30V11H25.6Z" fill="#22407f" />
    <path d="M32 5L38.4 11H51.4V30Q51.4 47.4 32 59Z" fill="#1a3266" />
    <path d="M32 17.6L35.6 25 43.6 26.2 37.8 31.8 39.2 39.8 32 36 24.8 39.8 26.2 31.8 20.4 26.2 28.4 25Z" fill="#f2c21f" />
    <rect x="23.6" y="44" width="16.8" height="3" rx="1.5" fill="#fff" opacity=".85" />
  </>
);

const Hospital = () => (
  <>
    <Ground y={57} w={25} />
    <rect x="6.6" y="27.6" width="50.8" height="29" rx="2.6" fill="#e9ecf2" stroke={STEEL} strokeWidth="1.1" />
    <rect x="19.6" y="6.6" width="24.8" height="50" rx="2.6" fill="#fff" stroke={STEEL} strokeWidth="1.1" />
    <circle cx="32" cy="18.6" r="8.4" fill="#e23b4e" />
    <path d="M32 13.6V23.6M27 18.6H37" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
    <rect x="10.6" y="33" width="5.6" height="5.6" rx="1" fill="#9fcdf3" /><rect x="10.6" y="43" width="5.6" height="5.6" rx="1" fill="#9fcdf3" />
    <rect x="47.8" y="33" width="5.6" height="5.6" rx="1" fill="#9fcdf3" /><rect x="47.8" y="43" width="5.6" height="5.6" rx="1" fill="#9fcdf3" />
    <rect x="24" y="31.6" width="6" height="6" rx="1" fill="#9fcdf3" /><rect x="34" y="31.6" width="6" height="6" rx="1" fill="#9fcdf3" />
    <rect x="27.6" y="44" width="8.8" height="12.6" rx="1.4" fill="#2f6fdd" />
  </>
);

const Mic = () => (
  <>
    <path d="M16.6 28V31Q16.6 46.4 32 46.4Q47.4 46.4 47.4 31V28" fill="none" stroke="#6b7186" strokeWidth="3.6" strokeLinecap="round" />
    <path d="M32 46.4V55M23.6 56.4H40.4" stroke="#6b7186" strokeWidth="3.6" strokeLinecap="round" />
    <rect x="22.6" y="4.6" width="18.8" height="35" rx="9.4" fill="#e23b4e" />
    <path d="M32 4.6Q41.4 4.6 41.4 14V30.2Q41.4 39.6 32 39.6Z" fill="#c02539" />
    <path d="M27 14.6H31M27 20.6H31M27 26.6H31" stroke="#fff" strokeWidth="2" strokeLinecap="round" opacity=".8" />
    <circle cx="52" cy="14" r="5" fill="#e23b4e" /><circle cx="52" cy="14" r="2" fill="#fff" />
  </>
);

const Clock = () => (
  <>
    <circle cx="32" cy="32" r="26.4" fill="#7b4bd1" />
    <circle cx="32" cy="32" r="20.6" fill="#fff" />
    <path d="M32 14.6V17.6M32 46.4V49.4M14.6 32H17.6M46.4 32H49.4" stroke="#aab0bd" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M32 32V20.6M32 32L40.4 37.4" stroke="#23263a" strokeWidth="3.2" strokeLinecap="round" />
    <circle cx="32" cy="32" r="2.8" fill="#e23b4e" />
  </>
);

const Note = () => (
  <>
    <path d="M9.6 8.6H54.4V41L41 54.4H9.6Z" fill="#ffd866" stroke="#d9a916" strokeWidth="1.2" strokeLinejoin="round" />
    <path d="M54.4 41L41 54.4V45Q41 41 45 41Z" fill="#e8b92b" />
    <rect x="16.6" y="17.6" width="30.8" height="3" rx="1.5" fill="#8a6a0c" /><rect x="16.6" y="25.2" width="24" height="3" rx="1.5" fill="#8a6a0c" opacity=".7" /><rect x="16.6" y="32.8" width="27" height="3" rx="1.5" fill="#8a6a0c" opacity=".7" />
    <circle cx="32" cy="8.6" r="4.4" fill="#e23b4e" /><circle cx="30.8" cy="7.4" r="1.3" fill="#fff" opacity=".7" />
  </>
);

const Blood = () => (
  <>
    <path d="M32 4.6Q50.4 26.6 50.4 39Q50.4 58 32 58Q13.6 58 13.6 39Q13.6 26.6 32 4.6Z" fill="#e23b4e" />
    <path d="M32 4.6Q50.4 26.6 50.4 39Q50.4 58 32 58Z" fill="#c02539" />
    <path d="M32 31.6V46.4M24.6 39H39.4" stroke="#fff" strokeWidth="4.2" strokeLinecap="round" />
    <path d="M21 37Q21 30 26 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" opacity=".45" />
  </>
);

const ART = {
  car: Hatch, hatch: Hatch, sedan: Sedan, suv: Suv, muv: Muv, pickup: Pickup, truck: Truck, tractor: Tractor, bike: Bike, scooter: Scooter,
  phone: Phone, laptop: Laptop, kid: Kid, patient: Patient, person: Person, staff: Staff, pet: Pet, bag: Bag, luggage: Luggage,
  keys: Keys, door: Door, tag: TagArt,
  svc_theft: SvcTheft, svc_family: SvcFamily, svc_zones: SvcZones, svc_sos: SvcSos, svc_road: SvcRoad, svc_pack: SvcPack,
  live: Live, scan: Scan, call: Call, docs: Docs, card: Card, bell: Bell, community: Community, box: Box, receipt: ReceiptArt,
  gift: Gift, support: Support, gear: Gear, shopbag: ShopBag, sticker: Sticker, wallet: Wallet,
  torch: Torch, timer: Timer, ring: Ring, police: Police, hospital: Hospital, mic: Mic, clock: Clock,
  note: Note, blood: Blood,
};
export const ART_NAMES = Object.keys(ART);

// One picture. `name` is a key of ART; `paint` (#rrggbb) colours a vehicle.
export default function ItemArt({ name, paint, size = 44, style, className = "" }) {
  const Draw = ART[name] || ART.tag;
  return (
    <svg className={`ns-art ${className}`} viewBox="0 0 64 64" width={size} height={size} style={{ flex: "0 0 auto", display: "block", ...style }} aria-hidden="true" focusable="false" data-art={ART[name] ? name : "tag"}>
      <Draw paint={paint} />
    </svg>
  );
}

// The picture for something the customer owns. A photo the customer added
// (tags have one) is shown instead of the drawing.
export function OwnedArt({ item, size = 44, style }) {
  if (item?.photo_base64) {
    return <img src={item.photo_base64} alt="" width={size} height={size} style={{ flex: "0 0 auto", width: size, height: size, borderRadius: Math.round(size * 0.28), objectFit: "cover", ...style }} data-art="photo" />;
  }
  const { name, paint } = lookOfItem(item);
  return <ItemArt name={name} paint={paint} size={size} style={style} />;
}

// The picture for a row of the shop (a product or a safety service).
export function ProductArt({ product, size = 44, style }) {
  return <ItemArt name={artOfProduct(product)} size={size} style={style} />;
}
