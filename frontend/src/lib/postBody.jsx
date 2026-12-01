// Turn a post's plain text into paragraphs, headings and bullet lists.
// Nothing is rendered as HTML, so a post can never carry unsafe code.
//   blank line = new paragraph · "## " = heading · "- " = bullet · links become clickable
const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]])/g;

function withLinks(text) {
  return text.split(URL_RE).map((part, i) => (/^https?:\/\//.test(part)
    ? <a key={i} href={part} target="_blank" rel="noopener noreferrer nofollow" style={{ color: "var(--accent)", textDecoration: "underline" }}>{part}</a>
    : part));
}

// Group the lines into blocks: {type: "h" | "ul" | "p", lines: [...]}.
export function parsePost(text) {
  const blocks = [];
  let cur = null;
  const push = (type, line) => {
    if (!cur || cur.type !== type || type === "h") { cur = { type, lines: [] }; blocks.push(cur); }
    cur.lines.push(line);
  };
  for (const raw of (text || "").replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    if (!line) { cur = null; continue; }
    if (/^#{1,3}\s+/.test(line)) push("h", line.replace(/^#{1,3}\s+/, ""));
    else if (/^[-*•]\s+/.test(line)) push("ul", line.replace(/^[-*•]\s+/, ""));
    else push("p", line);
  }
  return blocks;
}

export default function PostBody({ text }) {
  return (
    <div className="nk-post">
      {parsePost(text).map((b, i) => {
        if (b.type === "h") return <h2 key={i}>{b.lines[0]}</h2>;
        if (b.type === "ul") return <ul key={i}>{b.lines.map((l, j) => <li key={j}>{withLinks(l)}</li>)}</ul>;
        return <p key={i}>{b.lines.map((l, j) => <span key={j}>{withLinks(l)}{j < b.lines.length - 1 && <br />}</span>)}</p>;
      })}
    </div>
  );
}
