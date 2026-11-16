import { CsrfForm as Form } from "~/lib/auth/CsrfForm";
import { featureRoute } from "~/lib/auth/feature.server";
import { protectedLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { Select } from "~/components/common/Select";
import { Link, useFetcher, useNavigation } from "react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { charactersApi } from "~/lib/api/characters.server";
import { loreApi } from "~/lib/api/lore.server";
import { ApiError, safeError } from "~/lib/api/client.server";
import { isId } from "~/lib/api/models";
import {
  categories,
  canonTypes,
  activationModes,
  readLoreInput,
  type LoreEntry,
} from "~/features/lore/model";
import { CharacterPage } from "~/features/characters/components/CharacterPage";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import type { Route } from "./+types/character-lore";
export async function loader({ params, request }: Route.LoaderArgs) {
  return protectedLoader(request, async (client) => {
    try {
      if (!isId(params.characterId)) throw new ApiError("notFound", 404);
      const [character, entries] = await Promise.all([
        charactersApi.get(params.characterId, request.signal, client),
        loreApi.list(params.characterId, request.signal, client),
      ]);
      return { character, entries, error: null };
    } catch (error) {
      return { character: null, entries: [], error: safeError(error) };
    }
  });
}
async function readForm(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError("validation", 400);
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 131072) {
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
  return new URLSearchParams(new TextDecoder().decode(bytes));
}
export async function action({ params, request }: Route.ActionArgs) {
  return featureRoute(
    request,
    async (client, csrf) => {
      if (!isId(params.characterId)) throw new ApiError("validation", 400);
      const form = await readForm(request),
        intent = form.get("intent"),
        id = form.get("entryId");
      csrf(form.get("_csrf"));
      if (intent === "preview") {
        const message = form.get("message") ?? "";
        if (!message.trim() || message.length > 16000)
          throw new ApiError("validation", 400);
        return {
          preview: await loreApi.preview(
            params.characterId,
            message,
            request.signal,
            client,
          ),
          saved: null,
          error: null,
        };
      }
      if (id && !isId(id)) throw new ApiError("validation", 400);
      if (intent === "save") {
        let input;
        try {
          input = readLoreInput(form);
        } catch {
          throw new ApiError("validation", 400);
        }
        await loreApi.save(
          params.characterId,
          id,
          input,
          request.signal,
          client,
        );
      } else if ((intent === "delete" || intent === "toggle") && id) {
        const version = Number(form.get("version"));
        if (
          !form.has("version") ||
          !Number.isSafeInteger(version) ||
          version < 0
        )
          throw new ApiError("validation", 400);
        if (intent === "delete")
          await loreApi.delete(
            params.characterId,
            id,
            version,
            request.signal,
            client,
          );
        else {
          const entry = await loreApi.get(
            params.characterId,
            id,
            request.signal,
            client,
          );
          const {
            name,
            content,
            keywords,
            category,
            canonType,
            activationMode,
            priority,
          } = entry;
          await loreApi.save(
            params.characterId,
            id,
            {
              name,
              content,
              keywords,
              category,
              canonType,
              activationMode,
              priority,
              enabled: form.get("enabled") === "true",
              version,
            },
            request.signal,
            client,
          );
        }
      } else throw new ApiError("validation", 400);
      return { saved: crypto.randomUUID(), preview: null, error: null };
    },
    (error) => ({ saved: null, preview: null, error }),
  );
}
const control =
  "mt-2 block w-full rounded-control border border-input-line bg-surface-raised px-3 py-2 text-sm text-ink";
export default function CharacterLore({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { t } = useTranslation();
  const busy = useNavigation().state !== "idle";
  const [editing, setEditing] = useState<LoreEntry | null>(null),
    [deleting, setDeleting] = useState<LoreEntry | null>(null);
  const [savedRevision, setSavedRevision] = useState(actionData?.saved);
  if (actionData?.saved && savedRevision !== actionData.saved) {
    setSavedRevision(actionData.saved);
    setEditing(null);
    setDeleting(null);
  }
  const opener = useRef<HTMLButtonElement | null>(null);
  const dialog = useRef<HTMLDialogElement>(null),
    heading = useRef<HTMLHeadingElement>(null);
  const preview = useFetcher<typeof action>();
  useEffect(() => {
    if (actionData?.saved) {
      dialog.current?.close();
      heading.current?.focus();
    }
  }, [actionData?.saved]);
  const { character, entries, error } = loaderData;
  const item = editing;
  return (
    <CharacterPage title={t("lore.title")}>
      <ApiFeedback error={error} retry />
      {character && (
        <>
          <Link
            to={`/characters/${character.id}`}
            className="text-focus underline"
          >
            {character.name}
          </Link>
          <p className="my-4 text-sm text-muted">{t("lore.notice")}</p>
          <ApiFeedback error={actionData?.error} retry />
          <section aria-label={t("lore.entries")} className="space-y-3">
            <h2 ref={heading} tabIndex={-1} className="text-lg font-medium">
              {t("lore.entries")}
            </h2>
            {!entries.length && <p>{t("lore.empty")}</p>}
            <ul className="space-y-3">
              {entries.map((entry) => (
                <li
                  key={entry.id}
                  className="rounded-panel border border-line bg-surface-raised p-4"
                >
                  <h3 className="font-medium">{entry.name}</h3>
                  <p className="text-sm text-muted">
                    {t(`lore.categories.${entry.category}`)} ·{" "}
                    {t(`lore.canonTypes.${entry.canonType}`)} ·{" "}
                    {t(`lore.modes.${entry.activationMode}`)} ·{" "}
                    {t("lore.priority")}: {entry.priority}
                  </p>
                  <p className="my-2 whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {entry.content}
                  </p>
                  <p className="text-sm text-muted [overflow-wrap:anywhere]">
                    {entry.keywords.join(" · ")}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-3">
                    <button
                      className="secondary-button"
                      disabled={busy}
                      onClick={() => setEditing(entry)}
                    >
                      {t("lore.edit")}
                    </button>
                    <Form method="post">
                      <input type="hidden" name="intent" value="toggle" />
                      <input type="hidden" name="entryId" value={entry.id} />
                      <input
                        type="hidden"
                        name="version"
                        value={entry.version}
                      />
                      <input
                        type="hidden"
                        name="enabled"
                        value={String(!entry.enabled)}
                      />
                      <button
                        className="secondary-button"
                        disabled={busy}
                        aria-label={t(
                          entry.enabled ? "lore.disable" : "lore.enable",
                        )}
                      >
                        {t(entry.enabled ? "lore.disable" : "lore.enable")}
                      </button>
                    </Form>
                    <button
                      className="secondary-button"
                      disabled={busy}
                      onClick={(event) => {
                        opener.current = event.currentTarget;
                        setDeleting(entry);
                        dialog.current?.showModal();
                      }}
                    >
                      {t("lore.delete")}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
          <section
            aria-label={t(item ? "lore.edit" : "lore.add")}
            className="my-6 rounded-panel border border-line p-4"
          >
            <h2 className="text-lg font-medium">
              {t(item ? "lore.edit" : "lore.add")}
            </h2>
            <Form
              key={`${item?.id ?? "new"}-${item?.version ?? actionData?.saved ?? 0}`}
              method="post"
              className="mt-3 space-y-4"
            >
              <input type="hidden" name="intent" value="save" />
              {item && (
                <>
                  <input type="hidden" name="entryId" value={item.id} />
                  <input type="hidden" name="version" value={item.version} />
                </>
              )}
              <fieldset
                disabled={busy}
                className="space-y-4 disabled:opacity-60"
              >
                <label className="block text-sm">
                  {t("lore.name")}
                  <input
                    className={control}
                    name="name"
                    required
                    maxLength={120}
                    defaultValue={item?.name ?? ""}
                  />
                </label>
                <label className="block text-sm">
                  {t("lore.content")}
                  <textarea
                    className={control}
                    name="content"
                    required
                    maxLength={8000}
                    rows={5}
                    defaultValue={item?.content ?? ""}
                  />
                </label>
                <label className="block text-sm">
                  {t("lore.keywords")}
                  <textarea
                    className={control}
                    name="keywords"
                    maxLength={2039}
                    rows={3}
                    aria-describedby="lore-keywords-hint"
                    defaultValue={item?.keywords.join("\n") ?? ""}
                  />
                </label>
                <p id="lore-keywords-hint" className="text-xs text-muted">
                  {t("lore.keywordsHint")}
                </p>
                {(
                  [
                    [
                      "category",
                      categories.map((value) => ({
                        value,
                        label: t(`lore.categories.${value}`),
                      })),
                      item?.category ?? "OTHER",
                    ],
                    [
                      "canonType",
                      canonTypes.map((value) => ({
                        value,
                        label: t(`lore.canonTypes.${value}`),
                      })),
                      item?.canonType ?? "CANON",
                    ],
                    [
                      "activationMode",
                      activationModes.map((value) => ({
                        value,
                        label: t(`lore.modes.${value}`),
                      })),
                      item?.activationMode ?? "KEYWORD",
                    ],
                  ] as const
                ).map(([field, values, value]) => (
                  <label key={field} className="block text-sm">
                    {t(`lore.${field}`)}
                    <Select
                      name={field}
                      className="mt-1 w-full"
                      defaultValue={value}
                    >
                      {values.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  </label>
                ))}
                <label className="block text-sm">
                  {t("lore.priority")}
                  <input
                    className={control}
                    type="number"
                    name="priority"
                    min={0}
                    max={100}
                    required
                    defaultValue={item?.priority ?? 50}
                  />
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    name="enabled"
                    defaultChecked={item?.enabled ?? true}
                  />
                  {t("lore.enabled")}
                </label>
                <div className="flex gap-3">
                  <button className="primary-button px-4 py-2" type="submit">
                    {t(busy ? "api.saving" : "lore.save")}
                  </button>
                  {item && (
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={() => setEditing(null)}
                    >
                      {t("characters.cancel")}
                    </button>
                  )}
                </div>
              </fieldset>
            </Form>
          </section>
          <section aria-label={t("lore.preview")} className="space-y-3 pb-6">
            <h2 className="text-lg font-medium">{t("lore.preview")}</h2>
            <p className="text-sm text-muted">{t("lore.previewHint")}</p>
            <Form fetcher={preview} method="post">
              <input type="hidden" name="intent" value="preview" />
              <label className="block text-sm">
                {t("lore.sample")}
                <textarea
                  className={control}
                  name="message"
                  required
                  maxLength={16000}
                  rows={3}
                />
              </label>
              <button
                disabled={preview.state !== "idle"}
                className="secondary-button mt-3"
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
                  <p key={row.id}>
                    {row.name} · {t(`lore.modes.${row.reason}`)} ·{" "}
                    {t("lore.priority")}: {row.priority} ·{" "}
                    {t("lore.characters", { count: row.characters })} ·{" "}
                    {t(`lore.result.${row.exclusion ?? "INCLUDED"}`)}
                  </p>
                ))}
              </div>
            )}
          </section>
          <dialog
            ref={dialog}
            onCancel={() => setDeleting(null)}
            onClose={() =>
              opener.current?.isConnected && opener.current.focus()
            }
            onKeyDown={(event) => {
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
            className="rounded-panel border border-line bg-surface-raised p-6 text-ink backdrop:bg-overlay/50"
            aria-labelledby="lore-delete-title"
          >
            <ApiFeedback error={actionData?.error} retry />
            <h2 id="lore-delete-title" className="font-medium">
              {t("lore.confirmDelete")}
            </h2>
            <p className="my-3">{deleting?.name}</p>
            <div className="flex gap-3">
              <button
                autoFocus
                className="secondary-button"
                onClick={() => {
                  dialog.current?.close();
                  setDeleting(null);
                }}
              >
                {t("characters.cancel")}
              </button>
              <Form method="post">
                <input type="hidden" name="intent" value="delete" />
                <input
                  type="hidden"
                  name="entryId"
                  value={deleting?.id ?? ""}
                />
                <input
                  type="hidden"
                  name="version"
                  value={deleting?.version ?? 0}
                />
                <button disabled={busy} className="primary-button px-4 py-2">
                  {t("lore.confirm")}
                </button>
              </Form>
            </div>
          </dialog>
        </>
      )}
    </CharacterPage>
  );
}
