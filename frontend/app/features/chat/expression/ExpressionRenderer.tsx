import { useTranslation } from "react-i18next";
import type { ExpressionSegment, ExpressionType } from "./parser";
const styles: Record<ExpressionType, string> = {
  dialogue: "",
  action: "italic text-muted",
  thought: "italic border-l-2 border-line pl-3 text-ink",
  narration: "block my-2 leading-7",
};
export function ExpressionRenderer({
  segments,
}: {
  segments: readonly ExpressionSegment[];
}) {
  const { t } = useTranslation();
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
