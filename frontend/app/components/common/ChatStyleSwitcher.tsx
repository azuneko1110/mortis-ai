import { useId } from "react";
import { useTranslation } from "react-i18next";
import { useChatStyle } from "~/features/chat/style/ChatStyleProvider";
import { chatStyles, type ChatStyle } from "~/features/chat/style/chatStyle";
import { PresetCover } from "~/features/characters/components/PresetCover";

export function ChatStyleSwitcher() {
  const { t } = useTranslation(),
    { style, setStyle } = useChatStyle();
  const id = useId();
  return (
    <div className="py-5">
      <p id={id} className="font-bold">
        {t("settings.chatStyle")}
      </p>
      <p id={`${id}-hint`} className="mt-1 text-sm leading-6 text-muted">
        {t("settings.chatStyleDescription")}
      </p>
      <div
        role="radiogroup"
        aria-labelledby={id}
        aria-describedby={`${id}-hint`}
        className="mt-4 grid gap-4 sm:grid-cols-2"
      >
        {chatStyles.map((option) => (
          <label
            key={option}
            className="style-card relative block cursor-pointer rounded-card border-2 border-line bg-canvas p-3 font-bold hover:border-input-line has-checked:border-brand-primary motion-safe:transition-colors"
          >
            <input
              type="radio"
              name={id}
              value={option}
              checked={option === style}
              onChange={() => setStyle(option)}
              className="choice-input"
            />
            <StylePreview style={option} />
            <span className="block px-1.5 pb-1 pt-3">
              {t(`settings.chatStyles.${option}`)}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

/** A miniature of each chat layout. */
function StylePreview({ style }: { style: ChatStyle }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-36 overflow-hidden rounded-control bg-surface"
    >
      {style === "VISUAL_NOVEL" ? (
        <>
          <span className="w-[36%] shrink-0">
            <PresetCover avatar="moon" />
          </span>
          <span className="flex flex-1 flex-col justify-center gap-2.5 px-5">
            <span className="h-1.5 w-4/5 rounded-round bg-input-line" />
            <span className="h-2.5 w-11/12 rounded-round bg-ink" />
            <span className="h-5 w-2/5 self-end rounded-chip bg-user-bubble" />
            <span className="h-2.5 w-7/10 rounded-round bg-ink" />
          </span>
        </>
      ) : (
        <span className="flex flex-1 flex-col justify-center gap-3 px-6">
          <span className="h-5 w-3/5 rounded-chip bg-character-bubble" />
          <span className="h-5 w-2/5 self-end rounded-chip bg-user-bubble" />
          <span className="h-5 w-2/3 rounded-chip bg-character-bubble" />
        </span>
      )}
    </span>
  );
}
