import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Select } from "./Select";
import { useChatStyle } from "~/features/chat/style/ChatStyleProvider";
import { chatStyles, isChatStyle } from "~/features/chat/style/chatStyle";

export function ChatStyleSwitcher() {
  const { t } = useTranslation(),
    { style, setStyle } = useChatStyle();
  const id = useId();
  return (
    <div className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium">
          {t("settings.chatStyle")}
        </label>
        <p id={`${id}-hint`} className="mt-1 text-sm leading-6 text-muted">
          {t("settings.chatStyleDescription")}
        </p>
      </div>
      <Select
        id={id}
        aria-describedby={`${id}-hint`}
        value={style}
        onChange={(event) => {
          if (isChatStyle(event.target.value)) setStyle(event.target.value);
        }}
        className="w-full shrink-0 sm:w-48"
      >
        {chatStyles.map((option) => (
          <option key={option} value={option}>
            {t(`settings.chatStyles.${option}`)}
          </option>
        ))}
      </Select>
    </div>
  );
}
