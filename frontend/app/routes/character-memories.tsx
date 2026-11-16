import { CsrfForm as Form } from "~/lib/auth/CsrfForm";
import { featureRoute } from "~/lib/auth/feature.server";
import { protectedLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { Select } from "~/components/common/Select";
import { Link, redirect, useNavigation } from "react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { charactersApi } from "~/lib/api/characters.server";
import { memoriesApi } from "~/lib/api/memories.server";
import { ApiError, safeError } from "~/lib/api/client.server";
import { isId } from "~/lib/api/models";
import {
  categories,
  extractionModes,
  type ExtractionMode,
  type Category,
  type Memory,
} from "~/features/memories/model";
import { CharacterPage } from "~/features/characters/components/CharacterPage";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import type { UiError } from "~/lib/api/types";
import type { Route } from "./+types/character-memories";

export async function loader({ params, request }: Route.LoaderArgs) {
  return protectedLoader(request, async (client) => {
    try {
      if (!isId(params.characterId)) throw new ApiError("notFound", 404);
      const [character, memories, settings, capabilities] = await Promise.all([
        charactersApi.get(params.characterId, request.signal, client),
        memoriesApi.list(params.characterId, request.signal, client),
        memoriesApi.settings(params.characterId, request.signal, client),
        memoriesApi.capabilities(params.characterId, request.signal, client),
      ]);
      return {
        character,
        memories,
        settings,
        capabilities,
        extractionRequestId: crypto.randomUUID(),
        error: null,
      };
    } catch (error) {
      return {
        character: null,
        memories: [],
        settings: {
          autoExtraction: false,
          extractionMode: "OFF" as ExtractionMode,
        },
        capabilities: null,
        extractionRequestId: crypto.randomUUID(),
        error: safeError(error),
      };
    }
  });
}
export async function action({ params, request }: Route.ActionArgs) {
  return featureRoute(
    request,
    async (client, csrf) => {
      if (!isId(params.characterId)) throw new ApiError("validation", 400);
      const reader = request.body?.getReader();
      if (!reader) throw new ApiError("validation", 400);
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.length;
          if (length > 16000) {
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
      const form = new URLSearchParams(new TextDecoder().decode(bytes));
      csrf(form.get("_csrf"));
      const intent = form.get("intent"),
        id = form.get("memoryId");
      if (intent === "settings") {
        const mode = form.get("extractionMode") as ExtractionMode;
        if (!extractionModes.includes(mode))
          throw new ApiError("validation", 400);
        await memoriesApi.setSettings(
          params.characterId,
          mode,
          request.signal,
          client,
        );
      } else if (intent === "backfill")
        await memoriesApi.backfill(params.characterId, request.signal, client);
      else if (intent === "extract") {
        const requestId = form.get("requestId");
        if (!isId(requestId)) throw new ApiError("validation", 400);
        await memoriesApi.extract(
          params.characterId,
          requestId,
          request.signal,
          client,
        );
      } else if (intent === "delete" && isId(id))
        await memoriesApi.delete(
          params.characterId,
          id,
          request.signal,
          client,
        );
      else if (intent === "save") {
        const category = form.get("category") as Category,
          content = form.get("content")?.trim(),
          provenance = form.get("conversationId") || null;
        if (
          !categories.includes(category) ||
          !content ||
          content.length > 1000 ||
          (id && !isId(id)) ||
          (provenance && !isId(provenance))
        )
          throw new ApiError("validation", 400);
        await memoriesApi.save(
          params.characterId,
          id || null,
          category,
          content,
          provenance,
          request.signal,
          client,
        );
      } else throw new ApiError("validation", 400);
      return redirect(`/characters/${params.characterId}/memories`);
    },
    (error) => ({ error }),
  );
}
function MemoryItem({
  item,
  busy,
  error,
}: {
  item: Memory;
  busy: boolean;
  error?: UiError;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <li className="rounded-panel border border-line bg-surface-raised p-4">
      <p className="text-sm text-muted">
        {t(`memories.categories.${item.category}`)} ·{" "}
        {t(`memories.sources.${item.source}`)}
      </p>
      {editing ? (
        <MemoryForm item={item} busy={busy} cancel={() => setEditing(false)} />
      ) : (
        <p className="my-3 whitespace-pre-wrap [overflow-wrap:anywhere]">
          {item.content}
        </p>
      )}
      <div className="mt-3 flex gap-3">
        <button
          type="button"
          className="secondary-button"
          disabled={busy}
          onClick={() => setEditing(!editing)}
        >
          {t("memories.edit")}
        </button>
        <button
          ref={opener}
          type="button"
          className="secondary-button"
          disabled={busy}
          onClick={() => {
            dialog.current?.showModal();
            dialog.current?.querySelector<HTMLButtonElement>("button")?.focus();
          }}
        >
          {t("memories.delete")}
        </button>
      </div>
      <dialog
        ref={dialog}
        aria-labelledby={`delete-${item.id}`}
        className="m-auto max-w-md rounded-panel border border-line bg-surface-raised p-6 text-ink shadow-soft backdrop:bg-overlay/50"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key !== "Tab") return;
          const buttons =
            event.currentTarget.querySelectorAll<HTMLButtonElement>(
              "button:not(:disabled)",
            );
          const first = buttons[0],
            last = buttons[buttons.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
        onClose={() => opener.current?.focus()}
      >
        <h2 id={`delete-${item.id}`} className="text-lg font-semibold">
          {t("memories.deleteTitle")}
        </h2>
        <ApiFeedback error={error} />
        <p className="my-4 text-sm text-muted">
          {t("memories.deleteDescription")}
        </p>
        <div className="flex gap-3">
          <button
            type="button"
            className="secondary-button"
            onClick={() => dialog.current?.close()}
          >
            {t("characters.cancel")}
          </button>
          <Form method="post">
            <input type="hidden" name="intent" value="delete" />
            <input type="hidden" name="memoryId" value={item.id} />
            <button className="secondary-button" disabled={busy}>
              {t("memories.confirmDelete")}
            </button>
          </Form>
        </div>
      </dialog>
    </li>
  );
}
function MemoryForm({
  item,
  busy,
  cancel,
}: {
  item?: Memory;
  busy: boolean;
  cancel?: () => void;
}) {
  const { t } = useTranslation();
  const id = item?.id ?? "new";
  return (
    <Form method="post" className="my-4 space-y-3">
      <input type="hidden" name="intent" value="save" />
      <input type="hidden" name="memoryId" value={item?.id ?? ""} />
      <input
        type="hidden"
        name="conversationId"
        value={item?.conversationId ?? ""}
      />
      <label className="block" htmlFor={`category-${id}`}>
        {t("memories.category")}
      </label>
      <Select
        id={`category-${id}`}
        name="category"
        defaultValue={item?.category ?? "USER_PREFERENCE"}
        className=""
      >
        {categories.map((category) => (
          <option key={category} value={category}>
            {t(`memories.categories.${category}`)}
          </option>
        ))}
      </Select>
      <label className="block" htmlFor={`content-${id}`}>
        {t("memories.content")}
      </label>
      <textarea
        id={`content-${id}`}
        name="content"
        required
        maxLength={1000}
        defaultValue={item?.content ?? ""}
        className="block min-h-24 w-full rounded-control border border-input-line bg-surface p-3"
      />
      <button className="primary-button px-4 py-2" disabled={busy}>
        {item ? t("memories.save") : t("memories.add")}
      </button>
      {cancel && (
        <button
          type="button"
          className="secondary-button ml-3"
          onClick={cancel}
        >
          {t("characters.cancel")}
        </button>
      )}
    </Form>
  );
}
export default function CharacterMemories({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";
  const {
    character,
    memories,
    settings,
    capabilities,
    extractionRequestId,
    error,
  } = loaderData;
  const previousCount = useRef(memories.length);
  useEffect(() => {
    if (memories.length < previousCount.current)
      document.getElementById("saved-memories")?.focus();
    previousCount.current = memories.length;
  }, [memories.length]);
  return (
    <CharacterPage title={t("memories.title")}>
      <Link
        to={character ? `/characters/${character.id}` : "/characters"}
        className="text-focus underline"
      >
        {t("memories.back")}
      </Link>
      <ApiFeedback error={error} retry />
      <ApiFeedback error={actionData?.error} />
      {busy && (
        <p role="status" className="my-3 text-sm">
          {t("memories.loading")}
        </p>
      )}
      {character && (
        <div className="mt-6 max-w-3xl space-y-6">
          <p className="text-sm text-muted">{t("memories.description")}</p>
          <Form
            method="post"
            className="rounded-panel border border-line bg-surface-raised p-4"
            key={settings.extractionMode}
          >
            <input type="hidden" name="intent" value="settings" />
            <label htmlFor="extraction-mode" className="block mb-2">
              {t("memories.extractionMode")}
            </label>
            <Select
              id="extraction-mode"
              name="extractionMode"
              defaultValue={settings.extractionMode}
              className=""
            >
              {extractionModes.map((mode) => (
                <option key={mode} value={mode}>
                  {t(`memories.modes.${mode}`)}
                </option>
              ))}
            </Select>
            <p className="my-3 text-sm text-muted">
              {t("memories.autoDescription")}
            </p>
            <button className="secondary-button" disabled={busy}>
              {t("memories.saveSettings")}
            </button>
          </Form>
          {capabilities && (
            <section
              aria-labelledby="semantic-status"
              className="rounded-panel border border-line bg-surface-raised p-4"
            >
              <h2 id="semantic-status" className="text-lg font-semibold">
                {t("memories.semanticTitle")}
              </h2>
              <p className="my-3 text-sm text-muted">
                {t(
                  capabilities.semanticEnabled
                    ? "memories.semanticOn"
                    : "memories.semanticOff",
                )}
              </p>
              <p className="text-sm">
                {t("memories.indexStatus", {
                  indexed: capabilities.indexed,
                  total: capabilities.total,
                })}
              </p>
              <Form method="post" className="mt-3">
                <input type="hidden" name="intent" value="backfill" />
                <button
                  className="secondary-button"
                  disabled={busy || !capabilities.semanticEnabled}
                >
                  {t("memories.backfill")}
                </button>
              </Form>
              <p className="my-3 text-sm text-muted">
                {t("memories.costNotice")}
              </p>
              <Form method="post">
                <input type="hidden" name="intent" value="extract" />
                <input
                  type="hidden"
                  name="requestId"
                  value={extractionRequestId}
                />
                <button
                  className="secondary-button"
                  disabled={busy || settings.extractionMode !== "LLM_ASSISTED"}
                >
                  {t("memories.extractNow")}
                </button>
              </Form>
              {capabilities.jobs.map((job) => (
                <p key={job.id} role="status" className="mt-3 text-sm">
                  {t(`memories.jobs.${job.status}`, { count: job.savedCount })}
                </p>
              ))}
              <Form method="get" className="mt-3">
                <button className="secondary-button" disabled={busy}>
                  {t("memories.refreshStatus")}
                </button>
              </Form>
            </section>
          )}
          <section aria-labelledby="add-memory">
            <h2 id="add-memory" className="text-lg font-semibold">
              {t("memories.add")}
            </h2>
            <MemoryForm key={memories.length} busy={busy} />
          </section>
          <section aria-labelledby="saved-memories">
            <h2
              id="saved-memories"
              tabIndex={-1}
              className="mb-3 text-lg font-semibold"
            >
              {t("memories.saved")}
            </h2>
            {memories.length ? (
              <ul className="space-y-3">
                {memories.map((item) => (
                  <MemoryItem
                    key={`${item.id}-${item.updatedAt}`}
                    item={item}
                    busy={busy}
                    error={actionData?.error}
                  />
                ))}
              </ul>
            ) : (
              <p className="text-muted">{t("memories.empty")}</p>
            )}
          </section>
        </div>
      )}
    </CharacterPage>
  );
}
