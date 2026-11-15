import { Select } from "~/components/common/Select";
import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import type { UiError } from "~/lib/api/types";
import {
  jumpUrl,
  mergeHits,
  searchPage,
  searchParams,
  type SearchPage,
  type SearchScope,
} from "./model";
export function ChatSearchDialog({
  conversationId,
  onNavigate,
}: {
  conversationId: string | null;
  onNavigate?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null),
    opener = useRef<HTMLButtonElement>(null),
    pending = useRef<AbortController | null>(null);
  const [query, setQuery] = useState(""),
    [scope, setScope] = useState<SearchScope>("ALL_CONVERSATIONS"),
    [page, setPage] = useState<SearchPage | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<UiError | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  function reset() {
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
    setPage(null);
    setError(null);
  }
  async function search(more = false) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setError(null);
    let params: URLSearchParams;
    try {
      params = searchParams(
        query,
        scope,
        conversationId,
        more ? page?.nextCursor : null,
      );
    } catch {
      setError({ kind: "validation" });
      return;
    }
    try {
      setBusy(true);
      if (!more) setPage(null);
      const response = await fetch(`/resources/chat-search?${params}`, {
        signal: controller.signal,
      });
      const data = await response.json();
      if (pending.current !== controller || controller.signal.aborted) return;
      if (!response.ok || data.error) {
        setError(data.error ?? { kind: "unexpected" });
        return;
      }
      const next = searchPage(data);
      setPage((previous) => ({
        ...next,
        results: more
          ? mergeHits(previous?.results ?? [], next.results)
          : next.results,
      }));
    } catch {
      if (pending.current === controller && !controller.signal.aborted)
        setError({ kind: "network" });
    } finally {
      if (pending.current === controller) setBusy(false);
    }
  }
  return (
    <>
      <button
        ref={opener}
        type="button"
        className="sidebar-action mt-1"
        onClick={() => dialog.current?.showModal()}
      >
        <Search size={17} aria-hidden="true" />
        {t("archive.search")}
      </button>
      <dialog
        ref={dialog}
        aria-label={t("archive.search")}
        onClose={() => {
          pending.current?.abort();
          opener.current?.focus();
        }}
        className="m-auto max-h-[85dvh] w-[calc(100%_-_2rem)] max-w-xl overflow-y-auto rounded-panel border border-line bg-surface-raised p-5 text-ink backdrop:bg-overlay/50"
      >
        <h2 className="text-lg font-semibold">{t("archive.search")}</h2>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void search();
          }}
          className="mt-4 space-y-3"
        >
          <label className="block text-sm">
            {t("archive.query")}
            <input
              autoFocus
              value={query}
              maxLength={400}
              onChange={(event) => {
                reset();
                setQuery(event.target.value);
              }}
              className="mt-1 w-full rounded-control border border-input-line bg-canvas p-2"
            />
          </label>
          <label className="block text-sm">
            {t("archive.scope")}
            <Select
              value={scope}
              onChange={(event) => {
                reset();
                setScope(event.target.value as SearchScope);
              }}
              className="ml-2"
            >
              <option value="ALL_CONVERSATIONS">{t("archive.all")}</option>
              <option value="CURRENT_CONVERSATION" disabled={!conversationId}>
                {t("archive.current")}
              </option>
            </Select>
          </label>
          <p className="text-xs text-muted">{t("archive.hint")}</p>
          <div className="flex gap-3">
            <button
              className="primary-button px-4 py-2"
              disabled={busy || !query.trim()}
            >
              {t("archive.search")}
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => dialog.current?.close()}
            >
              {t("archive.close")}
            </button>
          </div>
        </form>
        {busy && <p role="status">{t("archive.searching")}</p>}
        <ApiFeedback error={error} />
        {page && page.results.length === 0 && (
          <p role="status" className="mt-4">
            {t("archive.empty")}
          </p>
        )}
        <ul aria-label={t("archive.results")} className="mt-4 space-y-3">
          {page?.results.map((hit) => (
            <li key={hit.messageId}>
              <Link
                to={jumpUrl(hit)}
                onClick={() => {
                  dialog.current?.close();
                  onNavigate?.();
                }}
                className="block rounded-control border border-line p-3 text-sm hover:bg-hover [overflow-wrap:anywhere]"
              >
                <span className="block font-medium">
                  {hit.conversationTitle} ·{" "}
                  {hit.characterName ?? t("archive.noCharacter")}
                </span>
                <time className="text-xs text-muted" dateTime={hit.createdAt}>
                  {new Date(hit.createdAt).toLocaleString(
                    i18n.resolvedLanguage,
                  )}
                </time>
                <span className="mt-2 block whitespace-pre-wrap">
                  {hit.previewText}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        {page?.nextCursor && (
          <button
            type="button"
            disabled={busy}
            className="secondary-button mt-3"
            onClick={() => void search(true)}
          >
            {t("archive.more")}
          </button>
        )}
      </dialog>
    </>
  );
}
