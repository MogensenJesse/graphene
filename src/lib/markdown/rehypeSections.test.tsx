import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { expect, test } from "vitest";
import rehypeSections from "./rehypeSections";

const html = (markdown: string) =>
  renderToStaticMarkup(
    <ReactMarkdown rehypePlugins={[rehypeSections]}>{markdown}</ReactMarkdown>,
  );
// The sections of a text as "key>child tags", outermost first
const keys = (markdown: string) =>
  [...html(markdown).matchAll(/<section[^>]*data-fold="([^"]+)"/g)].map(
    (m) => m[1],
  );

test("a heading and what is under it, up to the next one of the same or a higher level, are one section", () => {
  const out = html("# A\n\none\n\n## B\n\ntwo\n\n## C\n\nthree\n\n# D\n\nfour");
  // A holds B and C (two sections of its own); D is the next top-level section
  expect(
    keys("# A\n\none\n\n## B\n\ntwo\n\n## C\n\nthree\n\n# D\n\nfour"),
  ).toEqual(["1:A:0", "2:B:0", "2:C:0", "1:D:0"]);
  expect(out.indexOf("<section")).toBeLessThan(out.indexOf("<h1"));
  // C ends where D begins: "three" is inside C's section, "four" is not
  expect(out).toMatch(/three<\/p>\s*<\/div><\/section><\/div><\/section>/);
  // the heading carries its own key for the chevron, and the text under it is in the section's body
  expect(out).toContain('<h2 data-fold-key="2:B:0">B</h2>');
  expect(out).toContain('<div class="md-section__body">');
});

test("a heading with nothing under it, one in a quote or a list, and text before the first heading stay as they are", () => {
  expect(keys("# A\n\n# B\n\ntext")).toEqual(["1:B:0"]);
  expect(keys("# A")).toEqual([]);
  expect(keys("intro\n\n> # Quoted\n>\n> words\n\n- # in a list\n")).toEqual(
    [],
  );
  expect(html("intro\n\n# A\n\ntext").startsWith("<p>intro</p>")).toBe(true);
});

test("the key counts the headings of one name and level in the order of the text, whether or not they have text under them", () => {
  expect(keys("## Done\n\nx\n\n## Done\n\ny\n\n### Done\n\nz")).toEqual([
    "2:Done:0",
    "2:Done:1",
    "3:Done:0",
  ]);
  // an empty heading before still counts
  expect(keys("## Done\n\n## Done\n\ny")).toEqual(["2:Done:1"]);
  // words are the text of the heading, with its formatting taken off, and white space made one space
  expect(keys("## **Done**   and `code`\n\nx")).toEqual(["2:Done and code:0"]);
});

test("a list inside a section keeps its items, and the text is the same as without the plugin", () => {
  const plain = renderToStaticMarkup(
    <ReactMarkdown>
      {"## Todo\n\n- [ ] a\n- [x] b\n\n## Next\n\nend"}
    </ReactMarkdown>,
  );
  const wrapped = html("## Todo\n\n- [ ] a\n- [x] b\n\n## Next\n\nend");
  const strip = (s: string) =>
    s
      .replace(/<\/?(section|div)[^>]*>/g, "")
      .replace(/ data-fold-key="[^"]*"/g, "")
      .replace(/\s+/g, "");
  expect(strip(wrapped)).toBe(strip(plain));
});
