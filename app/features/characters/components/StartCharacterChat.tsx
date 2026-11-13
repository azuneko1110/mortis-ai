import { useRef } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { useCharacters } from "../CharacterProvider";
import { useConversations } from "../../conversations/ConversationProvider";
import type { Character } from "../types/character";

export function StartCharacterChat({ character }: { character: Character }) {
  const { t } = useTranslation();
  const characters = useCharacters();
  const conversations = useConversations();
  const navigate = useNavigate();
  const started = useRef(false);
  return (
    <button
      type="button"
      className="primary-button px-4 py-2 text-sm"
      disabled={!characters.isReady || !conversations.isReady}
      onClick={() => {
        if (started.current || !characters.getCharacter(character.id)) return;
        started.current = true;
        const id = conversations.createConversation(
          t("characters.conversationTitle", { name: character.name }),
          character.id,
        );
        if (id) void navigate("/");
        else started.current = false;
      }}
    >
      {t("characters.startChat")}
    </button>
  );
}
