import { useFetcher } from "react-router";
import { useTranslation } from "react-i18next";
import { CsrfForm as Form } from "~/lib/auth/CsrfForm";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import type { action } from "~/routes/character-lore";

/** Tries a sample message against the saved entries; posts to the enclosing lore route. */
export function LorePreview() {
  const { t } = useTranslation();
  const preview = useFetcher<typeof action>();
  return (
    <section aria-label={t("lore.preview")} className="lore-card space-y-3">
      <h2 className="text-lg font-medium">{t("lore.preview")}</h2>
      <p className="text-sm text-muted">{t("lore.previewHint")}</p>
      <Form fetcher={preview} method="post">
        <input type="hidden" name="intent" value="preview" />
        <label className="block text-sm">
          {t("lore.sample")}
          <textarea
            className="lore-field mt-2 block resize-y"
            name="message"
            required
            maxLength={16000}
            rows={3}
          />
        </label>
        <button
          disabled={preview.state !== "idle"}
          className="secondary-button brand-outline-button mt-3 min-h-11"
        >
          {t("lore.test")}
        </button>
      </Form>
      <ApiFeedback error={preview.data?.error} />
      {preview.data?.preview && (
        <div role="status">
          <p>
            {t("lore.usage", {
              used: preview.data.preview.used,
              budget: preview.data.preview.budget,
            })}
          </p>
          {!preview.data.preview.included.length && (
            <p>{t("lore.noMatches")}</p>
          )}
          {[
            ...preview.data.preview.included,
            ...preview.data.preview.excluded,
          ].map((row) => (
            <p key={row.id} className="[overflow-wrap:anywhere]">
              {row.name} · {t(`lore.modes.${row.reason}`)} ·{" "}
              {t("lore.priority")}: {row.priority} ·{" "}
              {t("lore.characters", { count: row.characters })} ·{" "}
              {t(`lore.result.${row.exclusion ?? "INCLUDED"}`)}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
