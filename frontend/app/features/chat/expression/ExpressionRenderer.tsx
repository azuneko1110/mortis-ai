import { useTranslation } from "react-i18next";
import type { ExpressionSegment, ExpressionType } from "./parser";
import { expressionMarker } from "./parser";
import { parseNarration } from "./narration";
const narrationStyle = "text-[13px] leading-6 italic text-muted";
const styles: Record<ExpressionType, string> = {
  dialogue: "",
  action: "italic text-muted",
  thought: "italic border-l-2 border-line pl-3 text-ink",
  narration: "block my-2 leading-7",
};
export function ExpressionRenderer({
  segments,
  characterResponse = false,
  content,
}: {
  segments: readonly ExpressionSegment[];
  characterResponse?: boolean;
  content?: string;
}) {
  const { t } = useTranslation();
  // Parse the full raw reply, not the parser's bounded segments: a paragraph can
  // cross any number of SSE chunks or expression segment boundaries.
  if (
    characterResponse &&
    content !== undefined &&
    !content.startsWith(expressionMarker) &&
    !expressionMarker.startsWith(content)
  ) {
    return (
      <>
        {parseNarration(content).map((part, index) => (
          <span
            key={index}
            data-expression={part.narration ? "narration" : "dialogue"}
            className={part.narration ? narrationStyle : undefined}
          >
            {part.text}
          </span>
        ))}
      </>
    );
  }
  return (
    <>
      {segments.map((segment, index) => (
        <span
          key={index}
          data-expression={segment.type}
          className={
            characterResponse &&
            (segment.type === "narration" || segment.type === "action")
              ? `${narrationStyle}${segment.type === "narration" ? " block my-2" : ""}`
              : styles[segment.type]
          }
        >
          {segment.type === "thought" && (
            <span className="sr-only">{t("chat.fictionalThought")} </span>
          )}
          {segment.text}
        </span>
      ))}
    </>
  );
}
