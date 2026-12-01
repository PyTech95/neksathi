import { parsePost } from "./postBody";

test("heading, bullets and paragraphs are separate blocks even without blank lines", () => {
  const blocks = parsePost("Intro line one\nline two\n\n## Why it helps\n- Wrong parking\n- Accident\nAfter the list\n\n\nLast para");
  expect(blocks.map((b) => b.type)).toEqual(["p", "h", "ul", "p", "p"]);
  expect(blocks[0].lines).toEqual(["Intro line one", "line two"]);
  expect(blocks[1].lines).toEqual(["Why it helps"]);
  expect(blocks[2].lines).toEqual(["Wrong parking", "Accident"]);
});

test("empty text gives no blocks and html is kept as plain text", () => {
  expect(parsePost("")).toEqual([]);
  expect(parsePost("<script>alert(1)</script>")[0]).toEqual({ type: "p", lines: ["<script>alert(1)</script>"] });
});
