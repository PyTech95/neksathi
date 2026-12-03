// Big tappable tiles, each with its picture: used wherever someone picks what
// kind of vehicle or tag it is. Works as a radio group (one choice).
import ItemArt from "@/components/ItemArt";

export default function ArtPicker({ options, value, onChange, testid, label, columns = 4, size = 38 }) {
  return (
    <div className="ns-artpick" role="radiogroup" aria-label={label} data-testid={testid} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={value === o.value ? "on" : ""} onClick={() => onChange(o.value)} data-testid={`${testid}-${o.value}`}>
          <ItemArt name={o.art} size={size} />
          <span>{o.label}</span>
        </button>
      ))}
    </div>
  );
}
