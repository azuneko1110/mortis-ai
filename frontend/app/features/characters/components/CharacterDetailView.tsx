import { useEffect, useId, useRef, useState } from "react";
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
import { CharacterDestructiveDialog } from "./CharacterDestructiveDialog";
import { CharacterDocument } from "../document/CharacterDocument";

const tabs = ["profile", "examples", "rules"] as const;
type Tab = (typeof tabs)[number];

export function CharacterDetailView({
  character,
  portrait,
}: {
  character: Character;
  portrait: PortraitAvatar;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>("profile");
  const [source, setSource] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const page = useRef<HTMLElement>(null);
  const start = useRef<HTMLDivElement>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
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
  const field = (label: string, text: string) => (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold text-ink">{label}</h2>
      <CharacterDocument
        text={text || t("characters.notSet")}
        source={source}
      />
    </section>
  );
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
            className="mb-5 inline-flex min-h-11 items-center gap-2 rounded-control text-sm text-muted hover:text-ink"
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
            <div className="min-w-0 rounded-card border border-line bg-surface-raised p-4 sm:p-6">
              <div
                role="tablist"
                aria-label={t("characters.detail.information")}
                className="character-detail-tabs grid grid-cols-3 border-b border-line"
              >
                {tabs.map((name, index) => (
                  <button
                    key={name}
                    ref={(node) => {
                      buttons.current[index] = node;
                    }}
                    type="button"
                    role="tab"
                    id={`${id}-tab-${name}`}
                    aria-controls={`${id}-panel-${name}`}
                    aria-selected={tab === name}
                    tabIndex={tab === name ? 0 : -1}
                    onClick={() => setTab(name)}
                    onKeyDown={(event) => {
                      const next =
                        event.key === "ArrowRight"
                          ? (index + 1) % tabs.length
                          : event.key === "ArrowLeft"
                            ? (index + tabs.length - 1) % tabs.length
                            : event.key === "Home"
                              ? 0
                              : event.key === "End"
                                ? tabs.length - 1
                                : null;
                      if (next === null) return;
                      event.preventDefault();
                      setTab(tabs[next]);
                      buttons.current[next]?.focus();
                    }}
                    className="min-h-12 border-b-2 border-transparent px-1 py-2 text-sm font-medium"
                  >
                    {t(`characters.detail.${name}`)}
                  </button>
                ))}
              </div>
              <div className="my-4 flex justify-end">
                <button
                  type="button"
                  aria-pressed={source}
                  onClick={() => setSource(!source)}
                  className="min-h-11 rounded-button-md px-2 text-sm text-muted underline underline-offset-4"
                >
                  {t("characters.detail.source")}
                </button>
              </div>
              {tabs.map((name) => (
                <div
                  key={name}
                  id={`${id}-panel-${name}`}
                  role="tabpanel"
                  aria-labelledby={`${id}-tab-${name}`}
                  tabIndex={0}
                  hidden={tab !== name}
                  className="mx-auto max-w-[760px] space-y-8 rounded-control text-base leading-7 text-muted"
                >
                  {name === "profile" && (
                    <>
                      {field(
                        t("characters.description"),
                        character.description,
                      )}
                      {field(
                        t("characters.personality"),
                        character.personality,
                      )}
                    </>
                  )}
                  {name === "examples" && (
                    <>
                      {!character.exampleDialogues?.length ? (
                        <p>{t("characters.detail.noExamples")}</p>
                      ) : (
                        character.exampleDialogues.map((example, index) => (
                          <section
                            key={index}
                            className="space-y-4 border-b border-line pb-6 last:border-0 last:pb-0"
                          >
                            <h2 className="text-lg font-semibold text-ink">
                              {t("characters.examples.number", {
                                count: index + 1,
                              })}
                            </h2>
                            <div>
                              <h3 className="mb-2 text-sm font-semibold text-ink">
                                {t("characters.examples.user")}
                              </h3>
                              <CharacterDocument
                                text={example.user}
                                source={source}
                              />
                            </div>
                            <div>
                              <h3 className="mb-2 text-sm font-semibold text-ink">
                                {t("characters.examples.assistant")}
                              </h3>
                              <CharacterDocument
                                text={example.assistant}
                                source={source}
                              />
                            </div>
                          </section>
                        ))
                      )}
                    </>
                  )}
                  {name === "rules" && (
                    <>
                      {field(
                        t("characters.systemPrompt"),
                        character.systemPrompt,
                      )}
                      <dl className="space-y-4">
                        {[
                          [
                            t("characters.initiative.label"),
                            character.initiative
                              ? t(
                                  `characters.initiative.${character.initiative}`,
                                )
                              : t("characters.notSet"),
                          ],
                          [
                            t("characters.expression.style"),
                            character.expressionStyle
                              ? t(
                                  `characters.expression.styles.${character.expressionStyle}`,
                                )
                              : t("characters.notSet"),
                          ],
                          [
                            t("characters.expression.length"),
                            character.responseLength
                              ? t(
                                  `characters.expression.lengths.${character.responseLength}`,
                                )
                              : t("characters.notSet"),
                          ],
                          [
                            t("characters.expression.monologue"),
                            character.internalMonologueEnabled === undefined
                              ? t("characters.notSet")
                              : t(
                                  character.internalMonologueEnabled
                                    ? "characters.detail.enabled"
                                    : "characters.detail.disabled",
                                ),
                          ],
                        ].map(([label, value]) => (
                          <div key={label}>
                            <dt className="font-medium text-ink">{label}</dt>
                            <dd className="mt-1">{value}</dd>
                          </div>
                        ))}
                      </dl>
                      <p className="text-sm">{t("characters.demoNotice")}</p>
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
