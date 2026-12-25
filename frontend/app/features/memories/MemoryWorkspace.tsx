import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigation } from "react-router";
import { ArrowLeft, BookOpen, ChevronUp, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useIsGuest } from "~/lib/auth/account";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { useCsrf } from "~/lib/auth/CsrfForm";
import type { UiError } from "~/lib/api/types";
import { MemoryForm } from "./MemoryForm";
import { MemoryItem } from "./MemoryItem";
import { AdvancedMemory, ExtractionSettings } from "./MemorySettings";
import {
  memoryLimit,
  type Capabilities,
  type ExtractionMode,
  type Memory,
} from "./model";

const resultFocus = {
  save: "saved-memories",
  delete: "saved-memories",
  settings: "extraction-mode",
  backfill: "index-action",
  extract: "extract-action",
  refresh: "refresh-action",
} as const;
type Intent = keyof typeof resultFocus;
function isIntent(value: unknown): value is Intent {
  return typeof value === "string" && Object.hasOwn(resultFocus, value);
}

export function MemoryWorkspace({
  character,
  memories,
  settings,
  capabilities,
  extractionRequestId,
  error,
  actionError,
}: {
  character: { id: string; name: string } | null;
  memories: Memory[];
  settings: { extractionMode: ExtractionMode };
  capabilities: Capabilities | null;
  extractionRequestId: string;
  error: UiError | null;
  actionError?: UiError;
}) {
  const { t } = useTranslation();
  const guest = useIsGuest();
  const { token } = useCsrf();
  const navigating = useNavigation().state !== "idle";
  const busy = navigating || !!error;
  const location = useLocation();
  const [adding, setAdding] = useState(false);
  const [newFormKey, setNewFormKey] = useState(0);
  const [posted, setPosted] = useState<{
    key: string;
    intent: Intent;
    item: string;
  } | null>(null);
  const [notice, setNotice] = useState<{
    message: Intent;
    focus: string;
  } | null>(null);
  const locked = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  const addTrigger = useRef<HTMLButtonElement>(null);
  // Successful actions redirect back to this route. Only that submission may clear its draft.
  if (
    posted &&
    !busy &&
    !error &&
    !actionError &&
    posted.key !== location.key
  ) {
    setPosted(null);
    const { intent, item } = posted;
    if (intent === "save" && !item) {
      setAdding(false);
      setNewFormKey((n) => n + 1);
    }
    const focus =
      intent === "save" && item ? "edit-" + item : resultFocus[intent];
    setNotice({ message: intent, focus });
  }
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!busy) locked.current = false;
  }, [busy, location.key, actionError]);
  useEffect(() => {
    if (notice) document.getElementById(notice.focus)?.focus();
  }, [notice]);
  useEffect(() => {
    if (busy || !actionError || !posted) return;
    const target =
      posted.intent === "save"
        ? `content-${posted.item || "new"}`
        : posted.intent === "delete"
          ? `confirm-${posted.item}`
          : resultFocus[posted.intent];
    document.getElementById(target)?.focus();
  }, [actionError, busy, posted]);
  useEffect(() => {
    if (adding) document.getElementById("category-new")?.focus();
  }, [adding]);
  function capture(e: FormEvent<HTMLElement>) {
    if (!(e.target instanceof HTMLFormElement)) return;
    if (locked.current || busy) {
      e.preventDefault();
      return;
    }
    if (e.target.method === "post" && !token) return;
    const data = new FormData(e.target);
    const intent = data.get("intent") ?? "refresh";
    if (!isIntent(intent)) return;
    locked.current = true;
    setNotice(null);
    setPosted({
      key: location.key,
      intent,
      item: String(data.get("memoryId") ?? ""),
    });
  }
  function closeAdd() {
    setAdding(false);
    addTrigger.current?.focus();
  }
  const addButton = (
    <button
      ref={addTrigger}
      type="button"
      className="primary-button brand-button inline-flex min-h-11 items-center justify-center gap-2 px-4 py-2 text-sm font-medium"
      aria-expanded={adding}
      aria-controls="add-memory-form"
      disabled={busy || !token || (!adding && memories.length >= memoryLimit)}
      onClick={() => (adding ? closeAdd() : setAdding(true))}
    >
      {adding ? (
        <ChevronUp size={18} aria-hidden="true" />
      ) : (
        <Plus size={18} aria-hidden="true" />
      )}
      {t(adding ? "memories.hideForm" : "memories.add")}
    </button>
  );
  const saveError = posted?.intent === "save" ? actionError : undefined;
  return (
    <section
      aria-labelledby="memory-title"
      className="memory-workspace min-h-0 flex-1 overflow-y-auto bg-page px-4 py-5 text-text-primary sm:px-8 sm:py-8"
      onSubmitCapture={capture}
    >
      <div className="mx-auto grid w-full max-w-5xl gap-4 sm:gap-6">
        <header>
          <Link
            to={character ? `/characters/${character.id}` : "/characters"}
            className="mb-2 inline-flex max-md:hidden min-h-11 items-center gap-2 rounded-button-md text-sm text-text-secondary hover:text-ink"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            {t("memories.back")}
          </Link>
          <h1
            id="memory-title"
            ref={title}
            tabIndex={-1}
            className="text-2xl font-semibold tracking-tight outline-none sm:text-3xl"
          >
            {t("memories.title")}
          </h1>
          {character && (
            <p className="mt-2 text-sm leading-6 text-text-secondary">
              {t("memories.workspaceDescription", { name: character.name })}
            </p>
          )}
        </header>
        {error && <ApiFeedback error={error} retry />}
        {actionError && !posted && <ApiFeedback error={actionError} />}
        {(navigating || (notice && !error)) && (
          <p role="status" className="text-sm text-text-secondary">
            {navigating
              ? t("memories.loading")
              : t(`memories.feedback.${notice!.message}`)}
          </p>
        )}
        {character && (
          <>
            <section className="memory-card" aria-labelledby="saved-memories">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2
                    id="saved-memories"
                    tabIndex={-1}
                    className="memory-heading"
                  >
                    {t("memories.saved")}
                  </h2>
                  <p className="mt-1 text-sm text-text-secondary">
                    {t("memories.capacity", {
                      used: memories.length,
                      limit: memoryLimit,
                    })}
                  </p>
                </div>
                {memories.length > 0 && addButton}
              </div>
              {memories.length ? (
                <ul className="mt-4">
                  {memories.map((item) => (
                    <MemoryItem
                      key={`${item.id}-${item.updatedAt}`}
                      item={item}
                      busy={busy}
                      indexOnSave={!!capabilities?.semanticEnabled}
                      saveError={
                        posted?.item === item.id ? saveError : undefined
                      }
                      deleteError={
                        posted?.item === item.id && posted.intent === "delete"
                          ? actionError
                          : undefined
                      }
                    />
                  ))}
                </ul>
              ) : (
                <div className="mt-5 flex flex-col items-center gap-2 rounded-field bg-page px-4 py-6 text-center">
                  <BookOpen
                    size={26}
                    strokeWidth={1.6}
                    className="text-brand-primary"
                    aria-hidden="true"
                  />
                  <h3 className="font-semibold">{t("memories.empty")}</h3>
                  <p className="mb-2 max-w-prose text-sm leading-6 text-text-secondary">
                    {t("memories.emptyHelp")}
                  </p>
                  {addButton}
                </div>
              )}
            </section>
            <section
              id="add-memory-form"
              hidden={!adding}
              aria-labelledby="add-memory"
              className="memory-card"
            >
              <h2 id="add-memory" className="memory-heading mb-5">
                {t("memories.add")}
              </h2>
              <MemoryForm
                key={newFormKey}
                busy={busy}
                atCapacity={memories.length >= memoryLimit}
                indexOnSave={!!capabilities?.semanticEnabled}
                error={posted?.item === "" ? saveError : undefined}
                cancel={closeAdd}
              />
            </section>
            <ExtractionSettings
              key={settings.extractionMode}
              saved={settings.extractionMode}
              error={posted?.intent === "settings" ? actionError : undefined}
              busy={busy}
            />
            {capabilities && !guest && (
              <AdvancedMemory
                capabilities={capabilities}
                saved={settings.extractionMode}
                requestId={extractionRequestId}
                indexError={
                  posted?.intent === "backfill" ? actionError : undefined
                }
                extractError={
                  posted?.intent === "extract" ? actionError : undefined
                }
                busy={busy}
              />
            )}
          </>
        )}
      </div>
    </section>
  );
}
