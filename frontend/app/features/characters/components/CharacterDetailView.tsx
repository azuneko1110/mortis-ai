import { useEffect, useId, useRef } from "react";
import {
  ArrowLeft,
  BookOpen,
  Brain,
  Heart,
  MoreHorizontal,
  Pencil,
} from "lucide-react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { Character } from "../types/character";
import type { PortraitAvatar } from "../../portraits/model";
import { CharacterAvatar } from "./CharacterAvatar";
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
    { path: "edit", label: t("characters.edit"), icon: Pencil },
    { path: "memories", label: t("memories.title"), icon: Brain },
    { path: "state", label: t("characterState.title"), icon: Heart },
    { path: "lore", label: t("lore.title"), icon: BookOpen },
  ];
  return (
    <section
      ref={page}
      aria-labelledby={`${id}-name`}
      className="character-detail relative flex min-h-0 flex-1 flex-col"
    >
      <div className="character-detail-scroll min-h-0 flex-1 overflow-y-auto px-4 pt-5 sm:px-6">
        <div className="mx-auto w-full max-w-[1280px]">
          <Link
            to="/characters"
            className="mb-5 inline-flex max-md:hidden min-h-11 items-center gap-2 rounded-control text-sm text-muted hover:text-ink"
          >
            <ArrowLeft size={18} aria-hidden="true" />
            {t("characters.backToLibrary")}
          </Link>
          <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)] lg:gap-6 xl:grid-cols-[300px_minmax(0,1fr)]">
            <aside
              aria-label={t("characters.detail.management")}
              className="character-profile rounded-card border border-line bg-surface-raised p-4 sm:p-5"
            >
              <div className="character-profile-identity flex min-w-0 items-center gap-4 lg:flex-col lg:items-start">
                <CharacterAvatar
                  avatar={character.avatar}
                  size="card"
                  portrait={portrait}
                />
                <h1
                  id={`${id}-name`}
                  ref={heading}
                  tabIndex={-1}
                  className="min-w-0 text-2xl font-semibold tracking-tight outline-none [overflow-wrap:anywhere]"
                >
                  {character.name}
                </h1>
              </div>
              <div ref={start} className="character-detail-start">
                <StartCharacterChat
                  character={character}
                  className="brand-button-page w-full"
                />
              </div>
              <nav
                aria-label={t("characters.detail.management")}
                className="character-profile-management mt-4 grid grid-cols-1 gap-1 min-[360px]:grid-cols-2 lg:grid-cols-1"
              >
                {actions.map(({ path, label, icon: Icon }) => (
                  <Link
                    key={path}
                    to={`${base}/${path}`}
                    className="sidebar-action character-management-action gap-2 font-medium"
                  >
                    <Icon size={18} className="shrink-0" aria-hidden="true" />
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {label}
                    </span>
                  </Link>
                ))}
              </nav>
              <div className="character-profile-publication mt-1">
                <PublishCharacter character={character} />
              </div>
              <details
                className="character-profile-more mt-3 border-t border-line pt-3"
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
                  <MoreHorizontal size={18} aria-hidden="true" />
                  <span className="character-profile-more-label">
                    {t("characters.detail.more")}
                  </span>
                </summary>
                <div className="character-profile-more-content">
                  <CharacterDestructiveDialog character={character} reset />
                  <CharacterDestructiveDialog character={character} />
                </div>
              </details>
            </aside>
            <CharacterInformation character={character} />
          </div>
        </div>
      </div>
    </section>
  );
}
