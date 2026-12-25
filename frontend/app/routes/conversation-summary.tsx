import { CsrfForm as Form } from "~/lib/auth/CsrfForm";
import { featureRoute } from "~/lib/auth/feature.server";
import { protectedLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { Select } from "~/components/common/Select";
import { Link, redirect, useNavigation } from "react-router";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useIsGuest } from "~/lib/auth/account";
import { conversationsApi } from "~/lib/api/conversations.server";
import { summariesApi } from "~/lib/api/summaries.server";
import { ApiError, safeError } from "~/lib/api/client.server";
import { isId } from "~/lib/api/models";
import {
  summaryModes,
  type SummaryMode,
} from "~/features/conversation-summary/model";
import { CharacterPage } from "~/features/characters/components/CharacterPage";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import type { Route } from "./+types/conversation-summary";
export async function loader({ params, request }: Route.LoaderArgs) {
  return protectedLoader(request, async (client) => {
    try {
      if (!isId(params.conversationId)) throw new ApiError("notFound", 404);
      const [conversation, summary, jobs] = await Promise.all([
        conversationsApi.get(params.conversationId, request.signal, client),
        summariesApi.get(params.conversationId, request.signal, client),
        summariesApi.jobs(params.conversationId, request.signal, client),
      ]);
      return {
        conversation,
        summary,
        jobs,
        requestId: crypto.randomUUID(),
        error: null,
      };
    } catch (error) {
      return {
        conversation: null,
        summary: null,
        jobs: [],
        requestId: crypto.randomUUID(),
        error: safeError(error),
      };
    }
  });
}
export async function action({ params, request }: Route.ActionArgs) {
  return featureRoute(
    request,
    async (client, csrf) => {
      if (!isId(params.conversationId)) throw new ApiError("validation", 400);
      const reader = request.body?.getReader();
      if (!reader) throw new ApiError("validation", 400);
      let length = 0;
      const chunks: Uint8Array[] = [];
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.length;
          if (length > 40000) {
            await reader.cancel();
            throw new ApiError("validation", 413);
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      const form = new URLSearchParams(new TextDecoder().decode(bytes)),
        intent = form.get("intent");
      csrf(form.get("_csrf"));
      if (intent === "generate") {
        const id = form.get("requestId");
        if (!isId(id)) throw new ApiError("validation", 400);
        await summariesApi.generate(
          params.conversationId,
          id,
          request.signal,
          client,
        );
      } else {
        const raw = form.get("version");
        if (raw === null || !/^\d+$/.test(raw))
          throw new ApiError("validation", 400);
        const version = Number(raw);
        if (!Number.isSafeInteger(version))
          throw new ApiError("validation", 400);
        if (intent === "clear")
          await summariesApi.clear(
            params.conversationId,
            version,
            request.signal,
            client,
          );
        else if (intent === "mode") {
          const mode = form.get("mode") as SummaryMode;
          if (!summaryModes.includes(mode))
            throw new ApiError("validation", 400);
          await summariesApi.mode(
            params.conversationId,
            version,
            mode,
            request.signal,
            client,
          );
        } else if (intent === "edit") {
          const text = form.get("text")?.trim();
          if (!text || text.length > 3000)
            throw new ApiError("validation", 400);
          await summariesApi.edit(
            params.conversationId,
            version,
            text,
            request.signal,
            client,
          );
        } else throw new ApiError("validation", 400);
      }
      return redirect(`/conversations/${params.conversationId}/summary`);
    },
    (error) => ({ error }),
  );
}
export default function ConversationSummary({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { t } = useTranslation();
  const busy = useNavigation().state !== "idle";
  const guest = useIsGuest();
  const { conversation, summary, jobs, requestId, error } = loaderData;
  const dialog = useRef<HTMLDialogElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (dialog.current?.open) dialog.current.close();
  }, [summary?.version]);
  return (
    <CharacterPage title={t("summaries.title")}>
      <Link
        to={conversation ? `/?conversation=${conversation.id}` : "/"}
        className="text-link underline max-md:hidden"
      >
        {t("summaries.back")}
      </Link>
      <ApiFeedback error={error} retry />
      <ApiFeedback error={actionData?.error} />
      {busy && (
        <p role="status" className="my-3 text-sm">
          {t("summaries.loading")}
        </p>
      )}
      {summary && (
        <div className="mt-6 max-w-3xl space-y-5">
          <p className="text-sm text-muted">{t("summaries.description")}</p>
          <dl className="tile p-4 text-sm">
            <dt>{t("summaries.covered")}</dt>
            <dd>{summary.coveredMessageCount}</dd>
            <dt className="mt-3">{t("summaries.source")}</dt>
            <dd>{t(`summaries.sources.${summary.source}`)}</dd>
            <dt className="mt-3">{t("summaries.updated")}</dt>
            <dd>
              {summary.version === 0
                ? t("summaries.notSet")
                : summary.updatedAt}
            </dd>
          </dl>
          <p className="text-sm text-muted">
            {t("summaries.policy", {
              recent: summary.recentTurns,
              min: summary.minTurns,
              max: summary.maxCharacters,
              eligible: summary.eligibleOlderTurns,
            })}
          </p>
          <Form
            method="post"
            key={`mode-${summary.version}`}
            className="space-y-3"
          >
            <input type="hidden" name="intent" value="mode" />
            <input type="hidden" name="version" value={summary.version} />
            <label className="mb-2 block font-medium" htmlFor="summary-mode">
              {t("summaries.mode")}
            </label>
            <Select
              id="summary-mode"
              name="mode"
              defaultValue={summary.mode}
              className=""
            >
              {summaryModes.map((mode) => (
                <option key={mode} value={mode}>
                  {t(`summaries.modes.${mode}`)}
                </option>
              ))}
            </Select>
            <button disabled={busy} className="secondary-button ml-3">
              {t("summaries.saveMode")}
            </button>
          </Form>
          <Form
            method="post"
            key={`text-${summary.version}`}
            className="space-y-3"
          >
            <input type="hidden" name="intent" value="edit" />
            <input type="hidden" name="version" value={summary.version} />
            <label className="mb-2 block font-medium" htmlFor="summary-text">
              {t("summaries.text")}
            </label>
            <textarea
              id="summary-text"
              name="text"
              required
              maxLength={summary.maxCharacters}
              defaultValue={summary.text}
              className="block min-h-48 w-full rounded-control border border-input-line bg-card p-3"
            />
            <p className="text-sm text-muted">{t("summaries.editHelp")}</p>
            <button
              disabled={busy}
              className="primary-button min-h-11 px-4 py-2"
            >
              {t("summaries.save")}
            </button>
          </Form>
          {!summary.text && (
            <p className="text-muted">{t("summaries.empty")}</p>
          )}
          {!guest && (
            <p className="text-sm text-muted">{t("summaries.cost")}</p>
          )}
          <div className="flex flex-wrap gap-3">
            {!guest && (
              <Form method="post">
                <input type="hidden" name="intent" value="generate" />
                <input type="hidden" name="requestId" value={requestId} />
                <button
                  className="secondary-button"
                  disabled={
                    busy ||
                    summary.mode === "OFF" ||
                    summary.eligibleOlderTurns < summary.minTurns
                  }
                >
                  {t("summaries.generate")}
                </button>
              </Form>
            )}
            <Form method="get">
              <button className="secondary-button" disabled={busy}>
                {t("summaries.refresh")}
              </button>
            </Form>
            <button
              ref={trigger}
              type="button"
              className="secondary-button"
              disabled={busy || !summary.text}
              onClick={() => {
                dialog.current?.showModal();
                dialog.current
                  ?.querySelector<HTMLButtonElement>("button")
                  ?.focus();
              }}
            >
              {t("summaries.clear")}
            </button>
          </div>
          {jobs.map((job) => (
            <p key={job.id} role="status">
              {t(`summaries.jobs.${job.status}`)}
            </p>
          ))}
          <dialog
            ref={dialog}
            aria-labelledby="clear-summary-title"
            aria-describedby="clear-summary-help"
            className="m-auto w-[calc(100%_-_2rem)] max-w-md rounded-panel border border-line bg-surface-raised p-6 text-ink shadow-soft backdrop:bg-overlay/50"
            onClose={() => {
              if (trigger.current && !trigger.current.disabled)
                trigger.current.focus();
              else document.getElementById("summary-text")?.focus();
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key !== "Tab") return;
              const b = e.currentTarget.querySelectorAll<HTMLButtonElement>(
                  "button:not(:disabled)",
                ),
                first = b[0],
                last = b[b.length - 1];
              if (e.shiftKey && document.activeElement === first) {
                e.preventDefault();
                last?.focus();
              } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault();
                first?.focus();
              }
            }}
          >
            <h2 id="clear-summary-title" className="text-lg font-bold">
              {t("summaries.clearTitle")}
            </h2>
            <p id="clear-summary-help" className="my-3 text-sm text-muted">
              {t("summaries.clearHelp")}
            </p>
            <ApiFeedback error={actionData?.error} />
            <div className="mt-4 flex gap-3">
              <button
                type="button"
                className="secondary-button"
                onClick={() => dialog.current?.close()}
              >
                {t("characters.cancel")}
              </button>
              <Form method="post">
                <input type="hidden" name="intent" value="clear" />
                <input type="hidden" name="version" value={summary.version} />
                <button className="secondary-button" disabled={busy}>
                  {t("summaries.confirmClear")}
                </button>
              </Form>
            </div>
          </dialog>
        </div>
      )}
    </CharacterPage>
  );
}
