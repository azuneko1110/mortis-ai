import { useRevalidator } from "react-router";
import { useTranslation } from "react-i18next";
import type { UiError } from "~/lib/api/types";
export function ApiFeedback({
  error,
  retry = false,
}: {
  error: UiError | null | undefined;
  retry?: boolean;
}) {
  const { t } = useTranslation();
  const revalidator = useRevalidator();
  if (!error || error.kind === "cancelled") return null;
  return (
    <div
      role="alert"
      className="my-3 rounded-control border border-input-line bg-surface-raised p-3 text-sm text-ink"
    >
      <p>{t(`api.${error.kind}`)}</p>
      {retry && (
        <button
          type="button"
          className="mt-2 text-focus underline"
          disabled={revalidator.state !== "idle"}
          onClick={() => void revalidator.revalidate()}
        >
          {t("api.retry")}
        </button>
      )}
    </div>
  );
}
