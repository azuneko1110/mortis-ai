import { ApiFeedback } from "~/components/common/ApiFeedback";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCharacters } from "../CharacterProvider";
import { useConversations } from "../../conversations/ConversationProvider";
import type { Character } from "../types/character";

export function StartCharacterChat({
  character,
  className = "min-h-11 px-4 py-2 text-sm",
}: {
  character: Character;
  className?: string;
}) {
  const { t } = useTranslation();
  const characters = useCharacters();
  const conversations = useConversations();
  const started = useRef(false);
  const [attempted, setAttempted] = useState(false);
  return (
    <>
      <button
        type="button"
        className={`primary-button ${className}`}
        disabled={
          !characters.isReady || !conversations.isReady || conversations.busy
        }
        onClick={async () => {
          if (started.current || !characters.getCharacter(character.id)) return;
          started.current = true;
          setAttempted(true);
          const id = await conversations.createConversation(
            t("characters.conversationTitle", { name: character.name }),
            character.id,
          );
          if (!id) started.current = false;
        }}
      >
        {t("characters.startChat")}
      </button>
      {attempted && <ApiFeedback error={conversations.error} />}
    </>
  );
}
