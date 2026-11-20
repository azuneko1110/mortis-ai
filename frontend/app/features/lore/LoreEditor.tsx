import { ChevronDown } from "lucide-react";
import { useEffect, useRef, type FormEventHandler } from "react";
import { useTranslation } from "react-i18next";
import { Select } from "~/components/common/Select";
import { Switch } from "~/components/common/Switch";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { CsrfForm, useCsrf } from "~/lib/auth/CsrfForm";
import type { UiError } from "~/lib/api/types";
import {
  activationModes,
  categories,
  canonTypes,
  type LoreEntry,
} from "./model";

export function initialDraft(entry: LoreEntry | null) {
  return {
    name: entry?.name ?? "",
    content: entry?.content ?? "",
    keywords: entry?.keywords.join("\n") ?? "",
    activationMode: entry?.activationMode ?? "KEYWORD",
    category: entry?.category ?? "OTHER",
    canonType: entry?.canonType ?? "CANON",
    priority: String(entry?.priority ?? 50),
    enabled: entry?.enabled ?? true,
  };
}
type Draft = ReturnType<typeof initialDraft>;
export function LoreEditor({
  entry,
  draft,
  onChange,
  onCancel,
  onSubmit,
  busy,
  error,
}: {
  entry: LoreEntry | null;
  draft: Draft;
  onChange: (draft: Draft) => void;
  onCancel: () => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
  busy: boolean;
  error?: UiError | null;
}) {
  const { t } = useTranslation();
  const name = useRef<HTMLInputElement>(null);
  const { status } = useCsrf();
  useEffect(() => {
    if (status === "ready") name.current?.focus();
  }, [status]);
  const keywordMode = draft.activationMode === "KEYWORD";
  const title = t(entry ? "lore.edit" : "lore.add");
  const label = "block text-sm font-medium";
  const field = "lore-field mt-2 block";
  return (
    <section
      className="lore-card"
      aria-labelledby="lore-editor-title"
      id="lore-editor"
    >
      <h2 id="lore-editor-title" className="text-xl font-semibold">
        {title}
      </h2>
      <CsrfForm
        method="post"
        preventScrollReset
        onSubmit={onSubmit}
        onInvalidCapture={(event) => {
          const details = (event.target as HTMLElement).closest("details");
          if (details) details.open = true;
        }}
      >
        <input type="hidden" name="intent" value="save" />
        {entry && (
          <>
            <input type="hidden" name="entryId" value={entry.id} />
            <input type="hidden" name="version" value={entry.version} />
          </>
        )}
        <fieldset
          disabled={busy}
          className="min-w-0 space-y-6 pt-5 disabled:opacity-60"
        >
          <div className="space-y-4" role="group" aria-labelledby="lore-basic">
            <h3 id="lore-basic" className="font-semibold">
              {t("lore.basic")}
            </h3>
            <label className={label}>
              {t("lore.name")}
              <input
                ref={name}
                className={field}
                name="name"
                required
                maxLength={120}
                value={draft.name}
                onChange={(e) => onChange({ ...draft, name: e.target.value })}
              />
            </label>
            <label className={label}>
              {t("lore.content")}
              <textarea
                className={`${field} resize-y`}
                name="content"
                required
                rows={7}
                maxLength={8000}
                value={draft.content}
                onChange={(e) =>
                  onChange({ ...draft, content: e.target.value })
                }
              />
            </label>
          </div>
          <div
            className="space-y-4 border-t border-border-subtle pt-5"
            role="group"
            aria-labelledby="lore-rules"
          >
            <h3 id="lore-rules" className="font-semibold">
              {t("lore.rules")}
            </h3>
            <label className={label}>
              {t("lore.activationMode")}
              <Select
                className="mt-2 w-full"
                name="activationMode"
                value={draft.activationMode}
                onChange={(e) =>
                  onChange({
                    ...draft,
                    activationMode: e.target.value as Draft["activationMode"],
                  })
                }
              >
                {activationModes.map((value) => (
                  <option key={value} value={value}>
                    {t(`lore.modes.${value}`)}
                  </option>
                ))}
              </Select>
            </label>
            <div
              className={
                keywordMode ? "" : "border-l-2 border-border-subtle pl-4"
              }
            >
              <label className={label}>
                {t("lore.keywords")}
                <textarea
                  className={`${field} resize-y`}
                  rows={keywordMode ? 3 : 2}
                  name="keywords"
                  required={keywordMode}
                  maxLength={2039}
                  aria-describedby="lore-keyword-help"
                  value={draft.keywords}
                  onChange={(e) =>
                    onChange({ ...draft, keywords: e.target.value })
                  }
                />
              </label>
              <p id="lore-keyword-help" className="mt-2 text-sm text-muted">
                {!keywordMode && t("lore.optionalKeywords") + " "}
                {t("lore.keywordsHint")}
              </p>
            </div>
          </div>
          <details className="group rounded-field border border-border-subtle px-4">
            <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-2 py-2">
              <span className="grow font-medium">{t("lore.advanced")}</span>
              <span className="text-sm text-muted">
                {t(draft.enabled ? "lore.enabled" : "lore.disabled")}
              </span>
              <ChevronDown
                size={16}
                aria-hidden="true"
                className="text-muted group-open:rotate-180"
              />
            </summary>
            <div className="grid gap-4 border-t border-border-subtle py-4 sm:grid-cols-2">
              <label className={label}>
                {t("lore.category")}
                <Select
                  className="mt-2 w-full"
                  name="category"
                  value={draft.category}
                  onChange={(e) =>
                    onChange({
                      ...draft,
                      category: e.target.value as Draft["category"],
                    })
                  }
                >
                  {categories.map((value) => (
                    <option key={value} value={value}>
                      {t(`lore.categories.${value}`)}
                    </option>
                  ))}
                </Select>
              </label>
              <label className={label}>
                {t("lore.canonType")}
                <Select
                  className="mt-2 w-full"
                  name="canonType"
                  value={draft.canonType}
                  onChange={(e) =>
                    onChange({
                      ...draft,
                      canonType: e.target.value as Draft["canonType"],
                    })
                  }
                >
                  {canonTypes.map((value) => (
                    <option key={value} value={value}>
                      {t(`lore.canonTypes.${value}`)}
                    </option>
                  ))}
                </Select>
              </label>
              <label className={label}>
                {t("lore.priority")}
                <input
                  className={field}
                  name="priority"
                  type="number"
                  min={0}
                  max={100}
                  required
                  value={draft.priority}
                  onChange={(e) =>
                    onChange({ ...draft, priority: e.target.value })
                  }
                />
              </label>
              <div className="self-end">
                <Switch
                  name="enabled"
                  label={t("lore.enabled")}
                  checked={draft.enabled}
                  onChange={(e) =>
                    onChange({ ...draft, enabled: e.target.checked })
                  }
                />
              </div>
            </div>
          </details>
          <ApiFeedback error={error} retry />
          <div className="flex flex-col gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:justify-end">
            <button
              type="button"
              className="secondary-button brand-outline-button min-h-11"
              onClick={onCancel}
            >
              {t("characters.cancel")}
            </button>
            <button
              type="submit"
              className="primary-button brand-button min-h-11 px-4 py-2 text-sm"
            >
              {t(busy ? "api.saving" : "lore.save")}
            </button>
          </div>
        </fieldset>
      </CsrfForm>
    </section>
  );
}
