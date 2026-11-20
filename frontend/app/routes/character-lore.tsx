import { CsrfForm as Form } from "~/lib/auth/CsrfForm";
import { featureRoute } from "~/lib/auth/feature.server";
import { protectedLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { ArrowLeft, BookOpen, Plus } from "lucide-react";
import {
  Link,
  useBeforeUnload,
  useBlocker,
  useFetcher,
  useNavigation,
} from "react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { charactersApi } from "~/lib/api/characters.server";
import { loreApi } from "~/lib/api/lore.server";
import { ApiError, safeError } from "~/lib/api/client.server";
import { isId } from "~/lib/api/models";
import { readLoreInput, type LoreEntry } from "~/features/lore/model";
import { initialDraft, LoreEditor } from "~/features/lore/LoreEditor";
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
const entryLimit = 200;
type Intent = "save" | "delete" | "toggle";

export default function CharacterLore(props: Route.ComponentProps) {
  return <LoreWorkspace key={props.params.characterId} {...props} />;
}

function LoreWorkspace({
  loaderData,
  actionData,
  params,
}: Route.ComponentProps) {
  const { t } = useTranslation();
  const { character, entries, error } = loaderData;
  const busy = useNavigation().state !== "idle";
  const preview = useFetcher<typeof action>();
  const [editor, setEditor] = useState<{
    entry: LoreEntry | null;
    draft: ReturnType<typeof initialDraft>;
  } | null>(null);
  const [deleting, setDeleting] = useState<LoreEntry | null>(null);
  const [posted, setPosted] = useState<Intent | null>(null);
  const [notice, setNotice] = useState<Intent | null>(null);
  const locked = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const editorTrigger = useRef<HTMLButtonElement | null>(null);
  const dirty =
    !!editor &&
    JSON.stringify(editor.draft) !== JSON.stringify(initialDraft(editor.entry));
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  useBeforeUnload((event) => {
    if (dirty) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  useEffect(() => {
    if (blocker.state === "blocked") {
      if (window.confirm(t("lore.discard"))) blocker.proceed();
      else blocker.reset();
    }
  }, [blocker, t]);

  const [receipt, setReceipt] = useState(actionData?.saved);
  if (actionData?.saved && actionData.saved !== receipt) {
    setReceipt(actionData.saved);
    if (
      posted === "save" ||
      (posted === "delete" && deleting?.id === editor?.entry?.id)
    )
      setEditor(null);
    setNotice(posted);
    setDeleting(null);
  }
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!busy) locked.current = false;
  }, [busy, actionData]);
  useEffect(() => {
    if (!receipt || !notice) return;
    dialog.current?.close();
    if (notice === "save" || notice === "delete") heading.current?.focus();
  }, [receipt, notice]);

  function submit(intent: Intent) {
    return (event: FormEvent<HTMLFormElement>) => {
      if (locked.current || busy) {
        event.preventDefault();
        return;
      }
      locked.current = true;
      setPosted(intent);
      setNotice(null);
    };
  }
  function canDiscard() {
    return !dirty || window.confirm(t("lore.discard"));
  }
  function openEditor(entry: LoreEntry | null, trigger: HTMLButtonElement) {
    if (editor && editor.entry?.id === entry?.id) {
      document
        .querySelector<HTMLInputElement>("#lore-editor input[name=name]")
        ?.focus();
      return;
    }
    if (!canDiscard()) return;
    editorTrigger.current = trigger;
    setPosted(null);
    setNotice(null);
    setEditor({ entry, draft: initialDraft(entry) });
  }
  function cancel() {
    if (!canDiscard()) return;
    setEditor(null);
    setPosted(null);
    if (editorTrigger.current?.isConnected) editorTrigger.current.focus();
    else heading.current?.focus();
  }
  const addButton = (
    <button
      type="button"
      className="primary-button brand-button inline-flex min-h-11 items-center justify-center gap-2 px-4 py-2 text-sm"
      disabled={busy || entries.length >= entryLimit}
      aria-expanded={!!editor && !editor.entry}
      onClick={(e) => openEditor(null, e.currentTarget)}
    >
      <Plus size={18} aria-hidden="true" />
      {t("lore.add")}
    </button>
  );
  return (
    <section
      aria-labelledby="lore-title"
      className="lore-workspace min-h-0 flex-1 overflow-y-auto bg-page px-4 py-5 text-text-primary sm:px-8 sm:py-8"
    >
      <div className="mx-auto grid w-full max-w-5xl gap-4 sm:gap-6">
        <header>
          <Link
            to={`/characters/${params.characterId}`}
            className="mb-2 inline-flex min-h-11 items-center gap-2 rounded-button-md text-sm text-text-secondary hover:text-ink"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            {t("lore.back")}
            {character && (
              <span className="[overflow-wrap:anywhere]">
                · {character.name}
              </span>
            )}
          </Link>
          <h1
            ref={title}
            tabIndex={-1}
            id="lore-title"
            className="text-2xl font-semibold tracking-tight outline-none sm:text-3xl"
          >
            {t("lore.title")}
          </h1>
          <p className="mt-2 text-base text-text-secondary">
            {t("lore.subtitle")}
          </p>
          <p className="mt-1 max-w-prose text-sm leading-6 text-muted">
            {t("lore.notice")}
          </p>
        </header>
        <ApiFeedback error={error} retry />
        {busy || notice ? (
          <p role="status" className="text-sm text-text-secondary">
            {busy ? t("api.saving") : notice && t(`lore.feedback.${notice}`)}
          </p>
        ) : null}
        {character && (
          <section className="lore-card" aria-labelledby="saved-lore-title">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2
                  ref={heading}
                  tabIndex={-1}
                  id="saved-lore-title"
                  className="text-lg font-semibold"
                >
                  {t("lore.entries")}
                </h2>
                <p className="mt-1 text-sm text-text-secondary">
                  {t("lore.capacity", {
                    used: entries.length,
                    limit: entryLimit,
                  })}
                </p>
              </div>
              {entries.length > 0 && addButton}
            </div>
            <ApiFeedback
              error={posted === "toggle" ? actionData?.error : null}
              retry
            />
            {entries.length === 0 ? (
              <div className="mt-4 flex flex-col items-center gap-2 rounded-field bg-page px-4 py-6 text-center">
                <BookOpen
                  size={28}
                  strokeWidth={1.6}
                  aria-hidden="true"
                  className="text-brand-primary"
                />
                <h3 className="font-semibold">{t("lore.empty")}</h3>
                <p className="mb-2 text-sm text-text-secondary">
                  {t("lore.emptyHelp")}
                </p>
                {addButton}
              </div>
            ) : (
              <ul className="mt-4 grid gap-3">
                {entries.map((entry) => (
                  <li
                    key={entry.id}
                    className="min-w-0 rounded-field border border-border-subtle p-4 [overflow-wrap:anywhere]"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                      <h3 className="min-w-0 font-semibold">{entry.name}</h3>
                      <span className="text-sm text-text-secondary">
                        {t(entry.enabled ? "lore.enabled" : "lore.disabled")}
                      </span>
                    </div>
                    <p className="mt-2 line-clamp-2 whitespace-pre-line text-sm leading-6">
                      {entry.content}
                    </p>
                    <p className="mt-2 text-sm text-muted">
                      {t(`lore.categories.${entry.category}`)} ·{" "}
                      {t(`lore.canonTypes.${entry.canonType}`)} ·{" "}
                      {t(`lore.modes.${entry.activationMode}`)} ·{" "}
                      {t("lore.priority")}: {entry.priority}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        className="secondary-button brand-outline-button min-h-11"
                        disabled={busy}
                        aria-expanded={editor?.entry?.id === entry.id}
                        onClick={(e) => openEditor(entry, e.currentTarget)}
                      >
                        {t("lore.edit")}
                      </button>
                      <Form
                        method="post"
                        preventScrollReset
                        onSubmit={submit("toggle")}
                      >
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
                          className="secondary-button brand-outline-button min-h-11"
                          disabled={busy || editor?.entry?.id === entry.id}
                        >
                          {t(entry.enabled ? "lore.disable" : "lore.enable")}
                        </button>
                      </Form>
                      <button
                        className="secondary-button destructive-outline-button min-h-11"
                        disabled={busy}
                        onClick={(event) => {
                          opener.current = event.currentTarget;
                          setDeleting(entry);
                          setPosted(null);
                          dialog.current?.showModal();
                        }}
                      >
                        {t("lore.delete")}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {editor && (
          <LoreEditor
            key={editor.entry?.id ?? "new"}
            entry={editor.entry}
            draft={editor.draft}
            onChange={(draft) => setEditor({ ...editor, draft })}
            busy={busy || !!error}
            error={posted === "save" ? actionData?.error : null}
            onCancel={cancel}
            onSubmit={submit("save")}
          />
        )}
        {character && (
          <>
            <section
              aria-label={t("lore.preview")}
              className="lore-card space-y-3"
            >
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
            <dialog
              ref={dialog}
              onCancel={(event) => {
                if (busy) event.preventDefault();
                else setDeleting(null);
              }}
              onClose={() =>
                opener.current?.isConnected
                  ? opener.current.focus()
                  : heading.current?.focus()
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
              className="m-auto max-w-[calc(100%-2rem)] rounded-panel border border-line bg-surface-raised p-6 text-ink backdrop:bg-overlay/50"
              aria-labelledby="lore-delete-title"
            >
              <ApiFeedback
                error={posted === "delete" ? actionData?.error : null}
                retry
              />
              <h2 id="lore-delete-title" className="font-medium">
                {t("lore.confirmDelete")}
              </h2>
              <p className="my-3 [overflow-wrap:anywhere]">{deleting?.name}</p>
              <div className="flex flex-wrap gap-3">
                <button
                  autoFocus
                  disabled={busy}
                  className="secondary-button brand-outline-button min-h-11"
                  onClick={() => {
                    dialog.current?.close();
                    setDeleting(null);
                  }}
                >
                  {t("characters.cancel")}
                </button>
                <Form
                  method="post"
                  preventScrollReset
                  onSubmit={submit("delete")}
                >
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
                  <button
                    disabled={busy}
                    className="secondary-button destructive-outline-button min-h-11"
                  >
                    {t("lore.confirm")}
                  </button>
                </Form>
              </div>
            </dialog>
          </>
        )}
      </div>
    </section>
  );
}
