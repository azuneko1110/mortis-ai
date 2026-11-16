export { pageLoader as loader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { CharacterPage } from "~/features/characters/components/CharacterPage";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import {
  LegacyDataError,
  readLegacyPreview,
  type ImportPreview,
  type LegacyErrorKind,
} from "~/features/legacy-import/snapshot";
import type { ImportReceipt } from "~/features/legacy-import/receipt";
import { useActionMutation } from "~/lib/api/useActionMutation";

export default function LegacyImport() {
  const { t } = useTranslation();
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [error, setError] = useState<LegacyErrorKind | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [receipt, setReceipt] = useState<ImportReceipt | null>(null);
  const mutation = useActionMutation();
  const sending = useRef(false);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (receipt) resultHeading.current?.focus();
  }, [receipt]);
  function inspect() {
    if (sending.current) return;
    setReceipt(null);
    setConfirmed(false);
    setPreview(null);
    setError(null);
    try {
      setPreview(readLegacyPreview(window.localStorage));
    } catch (error) {
      setError(
        error instanceof LegacyDataError ? error.kind : "storageUnavailable",
      );
    }
  }
  const counts = receipt ?? preview?.snapshot;
  const selected = preview?.activeConversationId
    ? receipt?.conversations.find(
        (item) => item.sourceId === preview.activeConversationId,
      )?.id
    : null;
  return (
    <CharacterPage title={t("legacyImport.title")}>
      <div className="max-w-2xl space-y-5">
        <p className="text-sm leading-6 text-muted">
          {t("legacyImport.description")}
        </p>
        <p className="text-sm leading-6 text-muted">
          {t("legacyImport.preservation")}
        </p>
        <p className="text-sm leading-6 text-muted">
          {t("legacyImport.limits")}
        </p>
        {!receipt && (
          <button
            type="button"
            className="secondary-button"
            onClick={inspect}
            disabled={mutation.busy}
          >
            {t("legacyImport.preview")}
          </button>
        )}
        {error && (
          <p role="alert" className="text-sm text-ink">
            {t(`legacyImport.errors.${error}`)}
          </p>
        )}
        {counts && (
          <dl
            aria-label={t("legacyImport.counts")}
            className="grid grid-cols-3 gap-3 rounded-panel border border-line bg-surface-raised p-4 text-center text-sm"
          >
            {(["characters", "conversations", "messages"] as const).map(
              (kind) => (
                <div key={kind}>
                  <dt>{t(`legacyImport.${kind}`)}</dt>
                  <dd className="mt-1 text-lg font-semibold">
                    {counts[kind].length}
                  </dd>
                </div>
              ),
            )}
          </dl>
        )}
        {preview && !receipt && (
          <form
            className="space-y-5"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!confirmed || sending.current) return;
              sending.current = true;
              try {
                const result = await mutation.submit<ImportReceipt>({
                  operation: "legacy.import",
                  snapshot: preview.snapshot,
                });
                if (result.ok) {
                  setReceipt(result.value);
                }
              } finally {
                sending.current = false;
              }
            }}
          >
            <p className="text-sm leading-6 text-muted">
              {t("legacyImport.timestampPolicy")}
            </p>
            <label className="flex items-start gap-3 text-sm leading-6">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={mutation.busy}
                onChange={(event) => setConfirmed(event.target.checked)}
                className="mt-1 size-4 accent-focus"
              />
              {t("legacyImport.confirm")}
            </label>
            <button
              type="submit"
              disabled={!confirmed || mutation.busy}
              className="primary-button px-4 py-2 text-sm disabled:opacity-60"
            >
              {t(
                mutation.busy
                  ? "legacyImport.importing"
                  : "legacyImport.import",
              )}
            </button>
            {mutation.busy && (
              <p role="status" className="text-sm text-muted">
                {t("legacyImport.importing")}
              </p>
            )}
            {mutation.error && (
              <>
                <ApiFeedback error={mutation.error} />
                {mutation.error.kind === "validation" &&
                mutation.error.fields?.length ? (
                  <div className="text-sm text-muted">
                    <p>{t("legacyImport.rejectedFields")}</p>
                    <ul className="list-inside list-disc">
                      {mutation.error.fields.slice(0, 10).map((field) => (
                        <li key={field}>{field}</li>
                      ))}
                    </ul>
                    {mutation.error.fields.length > 10 && (
                      <p>
                        {t("legacyImport.moreRejected", {
                          count: mutation.error.fields.length - 10,
                        })}
                      </p>
                    )}
                  </div>
                ) : null}
                <p className="text-sm text-muted">
                  {t("legacyImport.retryHelp")}
                </p>
              </>
            )}
          </form>
        )}
        {receipt && (
          <section
            className="space-y-3 rounded-panel border border-line bg-surface-raised p-5"
            aria-labelledby="import-result"
          >
            <h2
              id="import-result"
              ref={resultHeading}
              tabIndex={-1}
              className="font-semibold"
            >
              {t(
                receipt.replayed
                  ? "legacyImport.alreadyImported"
                  : "legacyImport.success",
              )}
            </h2>
            <p role="status" className="text-sm text-muted">
              {t("legacyImport.result", { count: receipt.adjustedTimestamps })}
            </p>
            {selected && (
              <Link
                to={`/?conversation=${selected}`}
                className="secondary-button"
              >
                {t("legacyImport.openConversation")}
              </Link>
            )}
            <Link to="/characters" className="secondary-button">
              {t("characters.backToLibrary")}
            </Link>
          </section>
        )}
      </div>
    </CharacterPage>
  );
}
