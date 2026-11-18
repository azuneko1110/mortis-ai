import { useTranslation } from "react-i18next";
import type { ExpressionSegment, ExpressionType } from "./parser";
import { blockParagraphs, characterBlocks } from "./blocks";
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
  streaming = false,
}: {
  segments: readonly ExpressionSegment[];
  characterResponse?: boolean;
  content?: string;
  streaming?: boolean;
}) {
  const { t } = useTranslation();
  if (characterResponse) {
    return (
      <div className="flex min-w-0 flex-col items-start gap-3">
        {characterBlocks(segments, content, streaming).map((block, index) => (
          <div
            key={index}
            data-character-block={block.type}
            className={`flex min-w-0 max-w-full flex-col gap-2.5 ${block.type === "dialogue" ? "character-bubble" : "character-narration"}`}
          >
            {blockParagraphs(block.segments, block.type === "dialogue").map(
              (paragraph, paragraphIndex) =>
                typeof paragraph === "string" ? (
                  paragraph
                ) : (
                  <p
                    key={paragraphIndex}
                    className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]"
                  >
                    {paragraph.map((segment, segmentIndex) => (
                      <span key={segmentIndex} data-expression={segment.type}>
                        {segment.type === "thought" && (
                          <span className="sr-only">
                            {t("chat.fictionalThought")}{" "}
                          </span>
                        )}
                        {segment.text}
                      </span>
                    ))}
                  </p>
                ),
            )}
          </div>
        ))}
      </div>
    );
  }
  return (
    <>
      {segments.map((segment, index) => (
        <span
          key={index}
          data-expression={segment.type}
          className={styles[segment.type]}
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
