import { ApiFeedback } from "~/components/common/ApiFeedback";
import { MessageCircle, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { useNavigation } from "react-router";
import { useTranslation } from "react-i18next";
import type { UiError } from "~/lib/api/types";
import { useCharacters } from "../CharacterProvider";
import { useConversations } from "../../conversations/ConversationProvider";
import type { Character } from "../types/character";

export function StartCharacterChat({
  character,
  className = "min-h-11 px-4 py-2 text-sm",
  compact = false,
}: {
  character: Pick<Character, "id" | "name">;
  className?: string;
  /** Icon buttons, for cards. */
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const characters = useCharacters();
  const conversations = useConversations();
  const navigation = useNavigation();
  const started = useRef(false);
  const [pending, setPending] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [actionError, setActionError] = useState<UiError | null>(null);
  const latest =
    conversations.latestByCharacter.get(character.id)?.id ??
    characters.getCharacter(character.id)?.latestConversationId;
  const ready = characters.isReady && conversations.isReady;
  const busy = pending || conversations.busy || navigation.state !== "idle";

  async function act(create: boolean) {
    if (
      started.current ||
      !ready ||
      busy ||
      !characters.getCharacter(character.id)
    )
      return;
    started.current = true;
    setPending(true);
    setAttempted(true);
    setActionError(null);
    try {
      if (create) {
        await conversations.createConversation(
          t("characters.conversationTitle", { name: character.name }),
          character.id,
        );
      } else if (latest) {
        // The existing chat loader retrieves history and reports stale/deleted
        // targets. Never create a replacement when Continue cannot load it.
        await conversations.selectConversation(latest);
      }
    } catch {
      setActionError({ kind: "unexpected" });
    } finally {
      started.current = false;
      setPending(false);
    }
  }

  if (!ready && conversations.availabilityError)
    return <ApiFeedback error={conversations.availabilityError} retry />;

  const label = !ready
    ? t("api.loading")
    : t(latest ? "characters.continueChat" : "characters.startChat");
  if (compact)
    return (
      <>
        <div className="flex gap-2" aria-busy={!ready || pending}>
          {ready && latest && (
            <button
              type="button"
              className="secondary-button size-11 px-0"
              aria-label={t("characters.newChat")}
              title={t("characters.newChat")}
              disabled={busy}
              onClick={() => void act(true)}
            >
              <Plus size={20} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className="primary-button brand-button flex size-11 items-center justify-center"
            aria-label={label}
            title={label}
            disabled={!ready || busy}
            onClick={() => void act(!latest)}
          >
            <MessageCircle size={20} aria-hidden="true" />
          </button>
        </div>
        {attempted && (
          <ApiFeedback error={actionError ?? conversations.error} />
        )}
      </>
    );

  return (
    <>
      <div className="character-chat-actions" aria-busy={!ready || pending}>
        <button
          type="button"
          className={`primary-button brand-button ${className}`}
          disabled={!ready || busy}
          onClick={() => void act(!latest)}
        >
          <span className="inline-flex min-w-0 items-center justify-center gap-2">
            <MessageCircle size={18} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0">{label}</span>
          </span>
        </button>
        {ready && latest && (
          <button
            type="button"
            className={`secondary-button brand-outline-button ${className}`}
            disabled={busy}
            onClick={() => void act(true)}
          >
            <span className="inline-flex min-w-0 items-center justify-center gap-2">
              <Plus size={18} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0">{t("characters.newChat")}</span>
            </span>
          </button>
        )}
      </div>
      {attempted && <ApiFeedback error={actionError ?? conversations.error} />}
    </>
  );
}
