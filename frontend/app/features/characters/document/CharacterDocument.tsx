import { createElement } from "react";
import { documentMarkdown, inlineMarkdown } from "./markdown";

function Inline({ text }: { text: string }) {
  return inlineMarkdown(text).map((part, key) =>
    part.kind === "text"
      ? part.text
      : createElement(part.kind, { key }, part.text),
  );
}

/** React text nodes escape all content. No HTML, remote images, or URL execution. */
export function CharacterDocument({
  text,
  source,
}: {
  text: string;
  source: boolean;
}) {
  if (source) return <pre className="character-document-source">{text}</pre>;
  return (
    <div className="character-document">
      {documentMarkdown(text).map((block, key) => {
        if (block.kind === "code")
          return (
            <pre key={key}>
              <code>{block.text}</code>
            </pre>
          );
        if (block.kind === "list") {
          const items = block.items.map((item, index) => (
            <li key={index}>
              <Inline text={item} />
            </li>
          ));
          return block.ordered ? (
            <ol key={key} start={block.start}>
              {items}
            </ol>
          ) : (
            <ul key={key}>{items}</ul>
          );
        }
        const tag =
          block.kind === "heading"
            ? `h${Math.min(6, block.level + 2)}`
            : block.kind === "quote"
              ? "blockquote"
              : "p";
        return createElement(tag, { key }, <Inline text={block.text} />);
      })}
    </div>
  );
}
