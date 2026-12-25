import { ArrowLeft, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useContext, useRef } from "react";
import { Link, useLocation, useRouteLoaderData } from "react-router";
import { useTranslation } from "react-i18next";
import type { loader } from "~/routes/home";
import { useCharacters } from "~/features/characters/CharacterProvider";
import { useConversations } from "~/features/conversations/ConversationProvider";
import { ConversationList } from "~/features/conversations/components/ConversationList";
import { CharacterAvatar } from "~/features/characters/components/CharacterAvatar";
import { ChatWindowContext } from "~/features/chat/ChatWindowProvider";
import { portraitSources } from "~/features/portraits/model";
import type { StateView } from "~/features/character-state/model";
import { hasMoodToShow } from "~/features/character-state/mood";
import { backTarget, isTopLevel } from "./mobile";
import { CompletedTurnRefresh } from "~/features/character-state/CompletedTurnRefresh";

interface AppHeaderProps {
  characterState?: StateView | null;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
}

export function AppHeader({
  characterState = null,
  sidebarOpen,
  onToggleSidebar,
}: AppHeaderProps) {
  const { t } = useTranslation();
  const { portraits } = useContext(ChatWindowContext);
  const history = useRouteLoaderData<typeof loader>("routes/home");
  const manager = useConversations(),
    characters = useCharacters();
  const conversation = manager.conversations.find(
    (c) => c.id === history?.conversationId,
  );
  const character = conversation?.characterId
    ? characters.getCharacter(conversation.characterId)
    : undefined;
  const desktopToggle = useRef<HTMLButtonElement>(null),
    mobileBack = useRef<HTMLAnchorElement>(null);
  const { pathname } = useLocation();
  const inChat = Boolean(history);
  const back = backTarget(pathname);
  return (
    <header
      className={`flex h-16 shrink-0 items-center justify-between gap-3 bg-canvas px-3 sm:px-6 ${isTopLevel(pathname) ? "max-md:hidden" : ""}`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <button
          ref={desktopToggle}
          type="button"
          className="icon-button hidden md:flex"
          onClick={onToggleSidebar}
          aria-label={t(
            sidebarOpen ? "header.collapseSidebar" : "header.expandSidebar",
          )}
          aria-expanded={sidebarOpen}
          aria-controls="desktop-sidebar"
        >
          {sidebarOpen ? (
            <PanelLeftClose size={19} aria-hidden="true" />
          ) : (
            <PanelLeftOpen size={19} aria-hidden="true" />
          )}
        </button>
        <Link
          ref={mobileBack}
          to={back.to}
          aria-label={t(back.label)}
          className={`-ml-1 flex min-h-11 min-w-11 items-center gap-2 rounded-control text-sm text-muted hover:text-ink md:hidden ${inChat ? "justify-center" : "px-2"}`}
        >
          <ArrowLeft size={20} aria-hidden="true" />
          {!inChat && t(back.label)}
        </Link>
        {character ? (
          <section
            aria-label={t("characters.chatHeader")}
            className="flex min-w-0 items-center gap-3"
          >
            <CharacterAvatar
              priority="high"
              avatar={character.avatar}
              portrait={{
                sources: portraitSources(portraits, true),
                alt: t("portraits.avatarAlt", { name: character.name }),
              }}
            />
            <div className="min-w-0">
              <p
                className="truncate text-sm font-medium"
                title={character.name}
              >
                {character.name}
              </p>
              {hasMoodToShow(characterState) && (
                <p
                  className="flex items-center gap-1.5 truncate text-xs text-muted"
                  data-testid="character-mood"
                >
                  <span
                    aria-hidden="true"
                    className="mood-chip-dot size-2 shrink-0 rounded-round"
                  />
                  {t("characterState.moodSummary", {
                    mood: t(
                      `characterState.moods.${characterState!.emotion.mood}`,
                    ),
                    stage: t(
                      `characterState.stages.${characterState!.relationship.stage}`,
                    ),
                  })}
                </p>
              )}
            </div>
          </section>
        ) : conversation ? (
          <p
            className="min-w-0 truncate text-sm font-medium"
            title={conversation.title}
          >
            {conversation.title}
          </p>
        ) : (
          <div
            className={`items-center gap-2.5 ${sidebarOpen ? "hidden" : "hidden md:flex"}`}
          >
            <img
              src="/mortis.png"
              alt=""
              width={32}
              height={32}
              className="hidden size-8 shrink-0 object-contain min-[380px]:block"
            />
            <span className="whitespace-nowrap text-sm font-semibold tracking-tight sm:text-base">
              {t("app.name")}
            </span>
          </div>
        )}
      </div>
      {character && history?.conversationId && !history.error && (
        <CompletedTurnRefresh key={character.id} characterId={character.id} />
      )}
      <ConversationList
        actionsFor={history?.conversationId ?? null}
        onFallbackFocus={() =>
          [desktopToggle.current, mobileBack.current]
            .find((button) => button?.getClientRects().length)
            ?.focus()
        }
      />
    </header>
  );
}
