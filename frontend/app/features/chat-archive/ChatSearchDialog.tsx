import { resourceFetch } from "~/lib/auth/response.client";
import { Select } from "~/components/common/Select";
import { useEffect, useId, useRef, useState } from "react";
import { Search, X } from "lucide-react";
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
function highlightedPreview(text: string, query: string) {
  const literal = query.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!literal) return text;
  return text.split(new RegExp(`(${literal})`, "iu")).map((part, index) =>
    index % 2 ? (
      <mark key={index} className="rounded-sm bg-brand-soft/25 text-inherit">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

export function ChatSearchDialog({
  conversationId,
  onNavigate,
}: {
  conversationId: string | null;
  onNavigate?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const descriptionId = useId(),
    hintId = useId();
  const dialog = useRef<HTMLDialogElement>(null),
    opener = useRef<HTMLButtonElement>(null),
    pending = useRef<AbortController | null>(null);
  const [query, setQuery] = useState(""),
    [scope, setScope] = useState<SearchScope>("ALL_CONVERSATIONS"),
    [page, setPage] = useState<SearchPage | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<UiError | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  // A cursor and its results are tied to the conversation that produced them.
  const [previousId, setPreviousId] = useState(conversationId);
  if (previousId !== conversationId) {
    setPreviousId(conversationId);
    if (scope === "CURRENT_CONVERSATION") {
      setPage(null);
      setBusy(false);
      setError(null);
      if (!conversationId) setScope("ALL_CONVERSATIONS");
    }
  }
  useEffect(() => {
    if (scope === "CURRENT_CONVERSATION") return () => pending.current?.abort();
  }, [conversationId, scope]);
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
      const response = await resourceFetch(`/resources/chat-search?${params}`, {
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
        aria-describedby={descriptionId}
        onClose={() => {
          pending.current?.abort();
          opener.current?.focus();
        }}
        className="chat-search-dialog m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-[520px] overflow-y-auto rounded-panel border border-border-subtle bg-card p-5 text-text-primary shadow-soft backdrop:bg-overlay/50 sm:p-6"
      >
        <header className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">{t("archive.search")}</h2>
            <p
              id={descriptionId}
              className="mt-2 text-sm leading-6 text-text-secondary"
            >
              {t("archive.description")}
            </p>
          </div>
          <button
            type="button"
            className="icon-button size-11"
            aria-label={t("archive.close")}
            onClick={() => dialog.current?.close()}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void search();
          }}
          className="mt-6"
        >
          <div className="space-y-5">
            <div>
              <label className="flex flex-col gap-2 text-sm font-medium">
                <span>{t("archive.query")}</span>
                <span className="relative block">
                  <Search
                    size={18}
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-text-secondary"
                  />
                  <input
                    autoFocus
                    value={query}
                    maxLength={400}
                    placeholder={t("archive.placeholder")}
                    aria-describedby={hintId}
                    onChange={(event) => {
                      reset();
                      setQuery(event.target.value);
                    }}
                    className="search-field font-normal placeholder:text-field-placeholder"
                  />
                </span>
              </label>
              <p id={hintId} className="mt-2 text-xs text-text-secondary">
                {t("archive.hint")}
              </p>
            </div>
            <label className="flex flex-col gap-2 text-sm font-medium">
              <span>{t("archive.scope")}</span>
              <Select
                value={scope}
                onChange={(event) => {
                  reset();
                  setScope(event.target.value as SearchScope);
                }}
                className="w-full font-normal"
              >
                <option value="ALL_CONVERSATIONS">{t("archive.all")}</option>
                <option value="CURRENT_CONVERSATION" disabled={!conversationId}>
                  {t("archive.current")}
                </option>
              </Select>
            </label>
          </div>
          <div className="mt-6 flex justify-end gap-3">
            <button
              type="button"
              className="secondary-button min-h-11"
              onClick={() => dialog.current?.close()}
            >
              {t("archive.cancel")}
            </button>
            <button
              type="submit"
              className="primary-button brand-button min-h-11 px-4 text-sm"
              disabled={busy || !query.trim()}
            >
              {t("archive.submit")}
            </button>
          </div>
        </form>
        {busy && (
          <p role="status" className="mt-4 text-sm text-text-secondary">
            {t("archive.searching")}
          </p>
        )}
        <ApiFeedback error={error} />
        {page && page.results.length === 0 && (
          <p role="status" className="mt-4 text-sm text-text-secondary">
            {t("archive.empty")}
          </p>
        )}
        <ul
          aria-label={t("archive.results")}
          className="space-y-3 not-empty:mt-6"
        >
          {page?.results.map((hit) => (
            <li key={hit.messageId}>
              <Link
                to={jumpUrl(hit)}
                onClick={() => {
                  dialog.current?.close();
                  onNavigate?.();
                }}
                className="block rounded-control border border-border-subtle p-3 text-sm hover:border-brand-soft hover:bg-brand-soft/5 [overflow-wrap:anywhere]"
              >
                <span className="block font-medium">
                  {hit.conversationTitle} ·{" "}
                  {hit.characterName ?? t("archive.noCharacter")}
                </span>
                <time
                  className="text-xs text-text-secondary"
                  dateTime={hit.createdAt}
                >
                  {new Date(hit.createdAt).toLocaleString(
                    i18n.resolvedLanguage,
                  )}
                </time>
                <span className="mt-2 block whitespace-pre-wrap">
                  {highlightedPreview(hit.previewText, query)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        {page?.nextCursor && (
          <button
            type="button"
            disabled={busy}
            className="secondary-button mt-3 min-h-11"
            onClick={() => void search(true)}
          >
            {t("archive.more")}
          </button>
        )}
      </dialog>
    </>
  );
}
