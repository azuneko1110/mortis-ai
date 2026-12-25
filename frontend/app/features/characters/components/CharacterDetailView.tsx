import { useEffect, useId, useRef } from "react";
import {
  ArrowLeft,
  BookOpen,
  Brain,
  ChevronRight,
  Heart,
  MoreHorizontal,
  Pencil,
} from "lucide-react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { Character } from "../types/character";
import type { PortraitAvatar } from "../../portraits/model";
import { MoodChip } from "../../character-state/MoodChip";
import { displaySize } from "./characterDisplay";
import { CharacterPicture } from "./CharacterPicture";
import { StartCharacterChat } from "./StartCharacterChat";
import { CharacterInformation } from "./CharacterInformation";
import { PublishCharacter } from "../../public-characters/PublishCharacter";
import { CharacterDestructiveDialog } from "./CharacterDestructiveDialog";

export function CharacterDetailView({
  character,
  portrait,
}: {
  character: Character;
  portrait: PortraitAvatar;
}) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  const page = useRef<HTMLElement>(null);
  const start = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    const action = start.current;
    if (!action) return;
    // Reserve the complete mobile action area, including safe area and API errors.
    const observer = new ResizeObserver(() => {
      page.current?.style.setProperty(
        "--detail-action-height",
        `${action.offsetHeight}px`,
      );
    });
    observer.observe(action);
    return () => observer.disconnect();
  }, []);
  const base = `/characters/${encodeURIComponent(character.id)}`;
  const actions = [
    { path: "state", label: t("characterState.title"), icon: Heart },
    { path: "memories", label: t("memories.title"), icon: Brain },
    { path: "lore", label: t("lore.title"), icon: BookOpen },
    { path: "edit", label: t("characters.edit"), icon: Pencil },
  ];
  return (
    <section
      ref={page}
      aria-labelledby={`${id}-name`}
      className="character-detail relative flex min-h-0 flex-1 flex-col"
    >
      <div className="character-detail-scroll min-h-0 flex-1 overflow-y-auto px-4 pt-4 sm:px-9 md:pt-2">
        <div className="mx-auto w-full max-w-[1280px]">
          <div className="character-detail-grid">
            <div className="character-detail-side">
              <div className="character-cover">
                <CharacterPicture
                  avatar={character.avatar}
                  portrait={portrait}
                  priority="high"
                />
              </div>
              <nav
                aria-label={t("characters.detail.management")}
                className="character-profile-management grid grid-cols-1 gap-2 min-[360px]:grid-cols-2 lg:grid-cols-1"
              >
                {actions.map(({ path, label, icon: Icon }) => (
                  <Link
                    key={path}
                    to={`${base}/${path}`}
                    className="tile flex min-h-12 min-w-0 items-center gap-3 px-3.5 py-2.5 text-[0.9375rem] font-bold text-ink hover:bg-hover motion-safe:transition-colors"
                  >
                    <Icon size={19} className="shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      {label}
                    </span>
                    <ChevronRight
                      size={18}
                      className="shrink-0 text-muted max-lg:hidden"
                      aria-hidden="true"
                    />
                  </Link>
                ))}
              </nav>
            </div>
            <div className="character-detail-main">
              <div className="character-profile min-w-0">
                <Link
                  to="/characters"
                  className="mb-2 inline-flex max-md:hidden min-h-11 items-center gap-2 rounded-control text-sm text-muted hover:text-ink"
                >
                  <ArrowLeft size={18} aria-hidden="true" />
                  {t("characters.backToLibrary")}
                </Link>
                <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
                  <h1
                    id={`${id}-name`}
                    ref={heading}
                    tabIndex={-1}
                    style={displaySize(character.name)}
                    className="min-w-0 text-[min(var(--display-size),3.25rem)] font-bold leading-[1.05] tracking-tight outline-none [overflow-wrap:anywhere] lg:text-[length:var(--display-size)]"
                  >
                    {character.name}
                  </h1>
                  <MoodChip characterId={character.id} className="mb-1" />
                </div>
              </div>
              <div className="character-detail-actions">
                <div ref={start} className="character-detail-start">
                  <StartCharacterChat
                    character={character}
                    className="brand-button-page"
                  />
                </div>
                <PublishCharacter character={character} />
                <details
                  className="character-profile-more ml-auto lg:ml-0"
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.currentTarget.open = false;
                      event.currentTarget.querySelector("summary")?.focus();
                    }
                  }}
                >
                  <summary
                    className="sidebar-action character-management-action list-none [&::-webkit-details-marker]:hidden"
                    aria-label={t("characters.detail.more")}
                  >
                    <MoreHorizontal size={20} aria-hidden="true" />
                  </summary>
                  <div className="character-profile-more-content">
                    <CharacterDestructiveDialog character={character} reset />
                    <CharacterDestructiveDialog character={character} />
                  </div>
                </details>
              </div>
              <CharacterInformation character={character} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
