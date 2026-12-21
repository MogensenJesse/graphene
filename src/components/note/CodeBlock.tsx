import { type ReactNode, useRef } from "react";
import { CheckIcon, CopyIcon } from "../ui/Icon";
import Tooltip from "../ui/Tooltip";

interface CodeBlockProps {
  children: ReactNode;
  // The data-* attributes the note's plugins put on the block: where it stands in the text, what a drag of it is (lib/markdown/rehypeMoveUnits)
  attrs?: Record<string, string>;
  // The fence's language tag; nothing is shown for an untagged block
  lang?: string;
  copied: boolean;
  // Receives the rendered text; callers that already hold the exact source may ignore it
  onCopy: (text: string) => void;
}

function CodeBlock({ children, attrs, lang, copied, onCopy }: CodeBlockProps) {
  const preRef = useRef<HTMLPreElement>(null);

  return (
    <div className="code-block" {...attrs}>
      <pre ref={preRef}>{children}</pre>
      <div className="code-block__bar">
        {lang && <span className="code-block__lang">{lang}</span>}
        <Tooltip label={copied ? "Copied" : "Copy code"}>
          <button
            type="button"
            className={`code-block__copy${copied ? " code-block__copy--copied" : ""}`}
            onClick={() => onCopy(preRef.current?.textContent ?? "")}
            aria-label="Copy code"
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

export default CodeBlock;
