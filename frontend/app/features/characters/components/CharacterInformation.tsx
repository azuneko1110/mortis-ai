import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Character } from "../types/character";
import type { PublicLore } from "../../public-characters/model";
import { CharacterDocument } from "../document/CharacterDocument";

type Tab = "profile" | "examples" | "rules" | "lore";

/** The authored settings of a character. Public characters also list their lore here. */
export function CharacterInformation({
  character,
  lore,
}: {
  character: Character;
  lore?: PublicLore[];
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>("profile");
  const [source, setSource] = useState(false);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const id = useId();
  const tabs: Tab[] = ["profile", "examples", "rules"];
  if (lore) tabs.push("lore");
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
    <div className="min-w-0 rounded-card border border-line bg-surface-raised p-4 sm:p-6">
      <div
        role="tablist"
        aria-label={t("characters.detail.information")}
        className={`character-detail-tabs grid border-b border-line ${lore ? "grid-cols-4" : "grid-cols-3"}`}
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
            {t(
              name === "lore"
                ? "publicCharacters.lore"
                : `characters.detail.${name}`,
            )}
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
              {field(t("characters.description"), character.description)}
              {field(t("characters.personality"), character.personality)}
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
                      <CharacterDocument text={example.user} source={source} />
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
          {name === "lore" &&
            (lore?.length ? (
              lore.map((entry) => (
                <section key={entry.id} className="space-y-3">
                  <h2 className="text-lg font-semibold text-ink">
                    {entry.name}
                  </h2>
                  {entry.keywords.length > 0 && (
                    <p className="text-sm">
                      {t("publicCharacters.keywords", {
                        keywords: entry.keywords.join(" · "),
                      })}
                    </p>
                  )}
                  <CharacterDocument text={entry.content} source={source} />
                </section>
              ))
            ) : (
              <p>{t("publicCharacters.noLore")}</p>
            ))}
          {name === "rules" && (
            <>
              {field(t("characters.systemPrompt"), character.systemPrompt)}
              <dl className="space-y-4">
                {[
                  [
                    t("characters.initiative.label"),
                    character.initiative
                      ? t(`characters.initiative.${character.initiative}`)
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
  );
}
