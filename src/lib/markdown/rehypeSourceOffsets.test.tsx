import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { expect, test } from "vitest";
import rehypeSections from "./rehypeSections";
import rehypeSourceOffsets from "./rehypeSourceOffsets";

const html = (markdown: string) =>
  renderToStaticMarkup(
    <ReactMarkdown rehypePlugins={[rehypeSourceOffsets, rehypeSections]}>
      {markdown}
    </ReactMarkdown>,
  );

test("paragraphs, headings, items and quotes say where they stand in the text", () => {
  const text = "# A\n\none\n\n- x\n- y\n\n> q";
  const out = html(text);
  expect(out).toContain('<h1 data-at="0:3" data-fold-key="1:A:0">A</h1>');
  expect(out).toContain('<p data-at="5:8">one</p>');
  expect(out).toContain('<li data-at="10:13">x</li>');
  expect(out).toContain('<li data-at="14:17">y</li>');
  expect(out).toContain('<blockquote data-at="19:22">');
  // the offsets are the text's own
  expect(text.slice(5, 8)).toBe("one");
  expect(text.slice(10, 13)).toBe("- x");
});

test("a text with Windows line breaks counts them", () => {
  expect(html("a\r\n\r\nb")).toContain('<p data-at="5:6">b</p>');
});
