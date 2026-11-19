import { Check, LockKeyhole } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  localized,
  eventTitle,
  type EventContent,
  type EventDetail,
  type EventSummary,
  type Relationship,
} from "./model";
export function CharacterEventList({
  events,
  disabled,
  onOpen,
}: {
  events: EventSummary[];
  disabled: boolean;
  onOpen: (event: EventSummary) => void;
}) {
  const { t, i18n } = useTranslation();
  if (!events.length)
    return (
      <p role="status" className="py-8 text-center text-sm text-text-secondary">
        {t("characterEvents.empty")}
      </p>
    );
  return (
    <ul className="space-y-4" aria-label={t("characterEvents.list")}>
      {events.map((event) => (
        <li
          key={event.eventId}
          className="rounded-card border border-border-subtle bg-card p-4"
        >
          <h3 className="break-words font-medium text-text-primary">
            {eventTitle(event, i18n.resolvedLanguage ?? "en")}
          </h3>
          <p className="mt-2 flex items-center gap-2 text-sm text-text-secondary">
            {event.status === "LOCKED" && (
              <LockKeyhole size={16} aria-hidden="true" />
            )}
            {event.completed && (
              <Check
                size={16}
                className="text-brand-primary"
                aria-hidden="true"
              />
            )}
            {t(`characterEvents.status.${event.status}`)}
          </p>
          {event.status === "LOCKED" && (
            <p className="mt-2 text-sm leading-6 text-text-secondary">
              {t("characterEvents.lockedHelp")}
            </p>
          )}
          {event.status !== "LOCKED" && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onOpen(event)}
              className={`${event.available ? "primary-button brand-button" : "secondary-button brand-outline-button"} mt-4 min-h-11 px-4 py-2 text-sm`}
            >
              {t(
                event.available
                  ? "characterEvents.start"
                  : event.completed
                    ? "characterEvents.viewResult"
                    : "characterEvents.continue",
              )}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
export function CharacterEventScene({
  scene,
  disabled,
  selected,
  onChoose,
}: {
  scene: EventDetail;
  disabled: boolean;
  selected?: string;
  onChoose: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  return (
    <section aria-label={t("characterEvents.scene")} className="space-y-6">
      {scene.content ? (
        <AuthoredEventContent content={scene.content} />
      ) : (
        scene.introduction && (
          <p className="character-narration whitespace-pre-wrap leading-7 [overflow-wrap:anywhere]">
            {scene.introduction}
          </p>
        )
      )}
      <div
        role="group"
        aria-label={t("characterEvents.choices")}
        className="flex flex-col gap-3"
      >
        {scene.choices.map((choice) => (
          <button
            key={choice.id}
            type="button"
            disabled={disabled}
            onClick={() => onChoose(choice.id)}
            className="secondary-button brand-outline-button min-h-11 whitespace-pre-wrap px-4 py-3 text-left text-sm leading-6 [overflow-wrap:anywhere]"
          >
            {scene.content
              ? localized(scene.content, i18n.resolvedLanguage ?? "en").choices[
                  choice.id
                ]
              : choice.text}
            {selected === choice.id && (
              <span className="ml-2">{t("characterEvents.selected")}</span>
            )}
          </button>
        ))}
      </div>
    </section>
  );
}
export function CharacterEventResult({ scene }: { scene: EventDetail }) {
  const { t } = useTranslation();
  const receipt = scene.resolution;
  if (!receipt) return null;
  return (
    <section aria-label={t("characterEvents.result")} className="space-y-4">
      <p
        role="status"
        className="flex items-center gap-2 text-sm font-medium text-brand-primary"
      >
        <Check size={18} aria-hidden="true" />
        {t("characterEvents.completed")}
      </p>
      {receipt.content ? (
        <AuthoredEventContent content={receipt.content} />
      ) : (
        receipt.narration && (
          <p className="character-narration whitespace-pre-wrap leading-7 [overflow-wrap:anywhere]">
            {receipt.narration}
          </p>
        )
      )}
      <div className="rounded-card border border-border-subtle bg-card p-4 text-sm text-text-secondary">
        <p>
          {t("characterEvents.resultStage", {
            stage: t(`characterState.stages.${receipt.relationship.stage}`),
          })}
        </p>
        <p className="mt-2">
          {t("characterEvents.changes", {
            familiarity: receipt.familiarityChange,
            trust: receipt.trustChange,
          })}
        </p>
        <p className="mt-3 text-xs leading-5">
          {t("characterEvents.historical")}
        </p>
      </div>
    </section>
  );
}
export function CurrentRelationship({ value }: { value: Relationship }) {
  const { t } = useTranslation();
  return (
    <section
      aria-label={t("characterEvents.currentRelationship")}
      className="mt-6 border-t border-border-subtle pt-4 text-sm text-text-secondary"
    >
      <h3 className="font-medium">
        {t("characterEvents.currentRelationship")}
      </h3>
      <p className="mt-2">
        {t("characterEvents.currentStage", {
          stage: t(`characterState.stages.${value.stage}`),
        })}
      </p>
      <p className="mt-1">
        {t("characterEvents.scores", {
          familiarity: value.familiarity,
          trust: value.trust,
        })}
      </p>
    </section>
  );
}

/** Author-provided type only; never parse punctuation, HTML or chat expressions. */
export function AuthoredEventContent({ content }: { content: EventContent }) {
  const { i18n } = useTranslation();
  const value = localized(content, i18n.resolvedLanguage ?? "en");
  return (
    <div lang={value.language} className="min-w-0 space-y-4">
      {value.blocks.map((block, index) => (
        <p
          key={index}
          className={`${block.type === "dialogue" ? "character-bubble" : "character-narration"} max-w-full whitespace-pre-wrap leading-7 [overflow-wrap:anywhere]`}
        >
          {block.text}
        </p>
      ))}
    </div>
  );
}
