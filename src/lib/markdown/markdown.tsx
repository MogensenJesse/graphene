import { isValidElement, type ReactNode } from "react";
import type { Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import CodeBlock from "../../components/note/CodeBlock";
import { useClipboard } from "../../hooks/useClipboard";
import { openLink } from "../openLink";
import rehypeCodeLines from "./rehypeCodeLines";
import rehypeMoveUnits, { dataProps } from "./rehypeMoveUnits";
import rehypeSections from "./rehypeSections";
import rehypeSourceOffsets from "./rehypeSourceOffsets";

// No `as const` — it makes the array readonly and triggers TS4104 on remarkPlugins
export const REMARK_PLUGINS = [remarkGfm, remarkBreaks];

// Colours fenced code by its language tag (```js), untagged or unknown tags stay plain, then puts each line in a span for
// the line numbers (rehypeCodeLines), and last wraps each heading with what is under it in a section the reading view can fold
// (rehypeSections). Each block also says where it stands in the text (rehypeSourceOffsets), for the position the editor opens at, and
// the pieces the reading view can drag say what they are (rehypeMoveUnits, after the sections are made).
export const REHYPE_PLUGINS = [
  rehypeHighlight,
  rehypeCodeLines,
  rehypeSourceOffsets,
  rehypeSections,
  rehypeMoveUnits,
];

// The <code> inside <pre> carries the fence's language as the class "language-js"
function languageOf(children: ReactNode): string {
  if (!isValidElement<{ className?: string }>(children)) return "";
  return /language-(\S+)/.exec(children.props.className ?? "")?.[1] ?? "";
}

// Fenced code in notes gets a copy button and a language label
function MarkdownPre({
  attrs,
  children,
}: {
  attrs?: Record<string, string>;
  children?: ReactNode;
}) {
  const { copy, copied } = useClipboard();
  return (
    <CodeBlock
      attrs={attrs}
      lang={languageOf(children)}
      copied={copied}
      onCopy={(text) => copy(text.replace(/\n$/, ""))}
    >
      {children}
    </CodeBlock>
  );
}

export const MARKDOWN_COMPONENTS: Components = {
  pre: ({ node, children }) => (
    <MarkdownPre attrs={dataProps(node)}>{children}</MarkdownPre>
  ),
  // A table wider than the column scrolls sideways inside its own box instead of crushing the cells (see _NoteDetail)
  table: ({ node, children }) => (
    <div className="md-table" {...dataProps(node)}>
      <table>{children}</table>
    </div>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      title={href}
      onClick={(e) => {
        // Never let a link navigate the app window; hand it to the default browser
        e.preventDefault();
        openLink(href);
      }}
    >
      {children}
    </a>
  ),
};
