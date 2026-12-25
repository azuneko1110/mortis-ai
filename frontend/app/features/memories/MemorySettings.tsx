import { useState } from "react";
import { ChevronDown, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { useIsGuest } from "~/lib/auth/account";
import type { UiError } from "~/lib/api/types";
import { Select } from "~/components/common/Select";
import { CsrfForm as Form } from "~/lib/auth/CsrfForm";
import {
  extractionModes,
  type Capabilities,
  type ExtractionMode,
} from "./model";

export function ExtractionSettings({
  saved,
  busy,
  error,
}: {
  saved: ExtractionMode;
  busy: boolean;
  error?: UiError;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState(saved);
  const guest = useIsGuest();
  const modes = extractionModes.filter(
    (value) => !guest || value !== "LLM_ASSISTED",
  );
  return (
    <section className="memory-card" aria-labelledby="extraction-heading">
      <h2 id="extraction-heading" className="memory-heading">
        {t("memories.settingsTitle")}
      </h2>
      <p className="mt-1 text-sm text-text-secondary">
        {t("memories.savedMode", { mode: t(`memories.modes.${saved}`) })}
      </p>
      <Form method="post" preventScrollReset className="mt-5">
        <input type="hidden" name="intent" value="settings" />
        <label className="memory-label" htmlFor="extraction-mode">
          {t("memories.extractionMode")}
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Select
            id="extraction-mode"
            className="w-full sm:max-w-sm"
            name="extractionMode"
            value={mode}
            disabled={busy}
            onChange={(e) => setMode(e.target.value as ExtractionMode)}
            aria-describedby="mode-help"
          >
            {modes.map((value) => (
              <option key={value} value={value}>
                {t(`memories.modes.${value}`)}
              </option>
            ))}
          </Select>
          <button
            className="secondary-button brand-outline-button min-h-11 gap-2"
            disabled={busy}
          >
            {t("memories.saveSettings")}
          </button>
        </div>
        <p
          id="mode-help"
          className="mt-2 text-sm leading-6 text-text-secondary"
        >
          {t(`memories.modeHelp.${mode}`)}
        </p>
        <ApiFeedback error={error} />
      </Form>
    </section>
  );
}

export function AdvancedMemory({
  capabilities,
  saved,
  requestId,
  indexError,
  extractError,
  busy,
}: {
  capabilities: Capabilities;
  saved: ExtractionMode;
  requestId: string;
  indexError?: UiError;
  extractError?: UiError;
  busy: boolean;
}) {
  const { t } = useTranslation();
  return (
    <details className="memory-card group">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 rounded-button-md [&::-webkit-details-marker]:hidden">
        <span>
          <span className="memory-heading block">{t("memories.advanced")}</span>
          <span className="mt-1 block text-sm leading-6 text-text-secondary">
            {t(
              capabilities.semanticEnabled
                ? "memories.indexOn"
                : "memories.indexOff",
            )}{" "}
            ·{" "}
            {t("memories.indexStatus", {
              indexed: capabilities.indexed,
              total: capabilities.total,
            })}
          </span>
        </span>
        <ChevronDown
          size={18}
          aria-hidden="true"
          className="shrink-0 text-brand-primary group-open:rotate-180"
        />
      </summary>
      <div className="mt-5 grid gap-5 border-t border-border-subtle pt-5">
        <section aria-labelledby="index-heading">
          <h3 id="index-heading" className="font-semibold">
            {t("memories.semanticTitle")}
          </h3>
          <p className="mt-2 max-w-prose text-sm leading-6 text-text-secondary">
            {t(
              capabilities.semanticEnabled
                ? "memories.semanticOn"
                : "memories.semanticOff",
            )}{" "}
            {t("memories.indexCost")} {t("memories.recallLimit")}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Form method="post" preventScrollReset>
              <input type="hidden" name="intent" value="backfill" />
              <button
                id="index-action"
                className="secondary-button brand-outline-button min-h-11 gap-2"
                disabled={busy || !capabilities.semanticEnabled}
              >
                {t("memories.backfill")}
              </button>
            </Form>
            <Form method="get" preventScrollReset>
              <button
                id="refresh-action"
                className="secondary-button brand-outline-button min-h-11 gap-2"
                disabled={busy}
              >
                <RefreshCw size={15} aria-hidden="true" />
                {t("memories.refreshStatus")}
              </button>
            </Form>
          </div>
          <ApiFeedback error={indexError} />
        </section>
        <section
          aria-labelledby="extract-heading"
          className="border-t border-border-subtle pt-5"
        >
          <h3 id="extract-heading" className="font-semibold">
            {t("memories.manualTitle")}
          </h3>
          <p className="mt-2 max-w-prose text-sm leading-6 text-text-secondary">
            {t("memories.extractCost")}
          </p>
          {saved !== "LLM_ASSISTED" && (
            <p className="mt-2 text-sm text-text-secondary">
              {t("memories.manualEligibility")}
            </p>
          )}
          <Form method="post" preventScrollReset className="mt-3">
            <input type="hidden" name="intent" value="extract" />
            <input type="hidden" name="requestId" value={requestId} />
            <button
              id="extract-action"
              className="secondary-button brand-outline-button min-h-11 gap-2"
              disabled={busy || saved !== "LLM_ASSISTED"}
            >
              {t("memories.extractNow")}
            </button>
          </Form>
          <ApiFeedback error={extractError} />
          {capabilities.jobs.map((job) => (
            <p key={job.id} role="status" className="mt-3 text-sm">
              {t(`memories.jobs.${job.status}`, { count: job.savedCount })}
            </p>
          ))}
        </section>
      </div>
    </details>
  );
}
