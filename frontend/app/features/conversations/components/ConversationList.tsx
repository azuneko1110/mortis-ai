import { Link, useNavigation } from "react-router";
import { ConversationExportButtons } from "~/features/chat-archive/ConversationExportButtons";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { useEffect, useLayoutEffect, useId, useRef, useState } from "react";
import { MessageSquare, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ConversationRow } from "./ConversationRow";
import { useConversations } from "../ConversationProvider";

interface ConversationListProps {
  /** Larger rows with portrait and time, for the chats page. */
  page?: boolean;
  actionsFor?: string | null;
  onFallbackFocus: () => void;
}
interface Operation {
  kind: "rename" | "delete";
  id: string;
  title: string;
}

export function ConversationList({
  page = false,
  onFallbackFocus,
  actionsFor,
}: ConversationListProps) {
  const { t } = useTranslation();
  const manager = useConversations();
  const navigation = useNavigation();
  const actionsOnly = actionsFor !== undefined;
  const conversations = actionsOnly
    ? manager.conversations.filter((c) => c.id === actionsFor)
    : manager.conversations;
  const [operation, setOperation] = useState<Operation | null>(null);
  const [draft, setDraft] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const deleted = useRef(false);
  const restoreDeleteFocus = useRef(false);
  const [closedRevision, setClosedRevision] = useState(0);
  const menuGroup = useId();
  const Container = actionsOnly ? "div" : "ul";
  const Item = actionsOnly ? "div" : "li";
  const headingId = useId();
  const descriptionId = useId();
  const inputId = useId();

  useEffect(() => {
    if (!operation) return;
    dialog.current?.showModal();
    if (operation.kind === "rename") {
      titleInput.current?.focus();
      titleInput.current?.select();
    } else cancel.current?.focus();
  }, [operation]);

  useLayoutEffect(() => {
    if (
      !restoreDeleteFocus.current ||
      manager.busy ||
      navigation.state !== "idle"
    )
      return;
    restoreDeleteFocus.current = false;
    const active = document.activeElement;
    // Wait for the commit that enables fallback controls and removes the opener.
    // Preserve focus if the user deliberately moved elsewhere after closing.
    if (
      active === document.body ||
      active === opener.current ||
      dialog.current?.contains(active)
    )
      onFallbackFocus();
  }, [closedRevision, manager.busy, navigation.state, onFallbackFocus]);

  function openOperation(
    kind: Operation["kind"],
    id: string,
    title: string,
    details: HTMLDetailsElement,
  ) {
    deleted.current = false;
    opener.current = details.querySelector("summary");
    details.open = false;
    setDraft(title);
    setOperation({ kind, id, title });
  }

  return (
    <>
      {!actionsOnly && manager.isReady && conversations.length === 0 && (
        <p className="mt-4 px-2 text-sm leading-6 text-muted">
          {t(manager.isReady ? "conversations.empty" : "conversations.loading")}
        </p>
      )}
      {(!actionsOnly || conversations.length > 0) && (
        <Container className={actionsOnly ? "" : "mt-3 space-y-1"}>
          {conversations.map((conversation) => (
            <Item
              key={conversation.id}
              className={
                actionsOnly
                  ? ""
                  : "flex min-w-0 items-center gap-1 rounded-control border border-transparent data-[selected=true]:border-line data-[selected=true]:bg-active"
              }
              data-selected={conversation.id === manager.activeConversationId}
            >
              {!actionsOnly && (
                <button
                  type="button"
                  aria-current={
                    conversation.id === manager.activeConversationId
                      ? "true"
                      : undefined
                  }
                  title={conversation.title}
                  onClick={() => {
                    manager.selectConversation(conversation.id);
                  }}
                  className={
                    page
                      ? "flex min-w-0 flex-1 items-center gap-3 rounded-control py-2.5 text-left hover:bg-hover"
                      : "conversation-item min-w-0 flex-1"
                  }
                >
                  {page ? (
                    <ConversationRow conversation={conversation} />
                  ) : (
                    <>
                      <MessageSquare
                        size={16}
                        className="shrink-0"
                        aria-hidden="true"
                      />
                      <span className="truncate">{conversation.title}</span>
                    </>
                  )}
                </button>
              )}
              <details
                name={menuGroup}
                className="relative mr-1 shrink-0"
                onKeyDown={(event) => {
                  if (event.key !== "Escape") return;
                  event.stopPropagation();
                  event.currentTarget.open = false;
                  event.currentTarget.querySelector("summary")?.focus();
                }}
              >
                <summary
                  aria-label={t("conversations.actions", {
                    title: conversation.title,
                  })}
                  className="icon-button cursor-pointer list-none [&::-webkit-details-marker]:hidden"
                >
                  <MoreHorizontal size={18} aria-hidden="true" />
                </summary>
                <div
                  role="group"
                  aria-label={t("conversations.actions", {
                    title: conversation.title,
                  })}
                  className="absolute right-0 top-full z-10 mt-1 w-48 rounded-control border border-line bg-surface-raised p-1 shadow-soft"
                >
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-button-md px-3 py-2 text-left text-sm max-md:min-h-11 hover:bg-hover motion-safe:transition-colors"
                    onClick={(event) => {
                      const details = event.currentTarget.closest("details");
                      if (details)
                        openOperation(
                          "rename",
                          conversation.id,
                          conversation.title,
                          details,
                        );
                    }}
                  >
                    <Pencil size={14} aria-hidden="true" />
                    {t("conversations.rename")}
                  </button>
                  <Link
                    to={`/conversations/${conversation.id}/summary`}
                    className="flex items-center rounded-control px-3 py-2 text-sm hover:bg-hover max-md:min-h-11"
                    onClick={(event) => {
                      const details = event.currentTarget.closest("details");
                      if (details) details.open = false;
                    }}
                  >
                    {t("summaries.title")}
                  </Link>
                  <ConversationExportButtons id={conversation.id} />
                  <div className="mt-1 border-t border-line pt-1">
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 rounded-button-md px-3 py-2 text-left text-sm max-md:min-h-11 text-danger hover:bg-hover motion-safe:transition-colors"
                      onClick={(event) => {
                        const details = event.currentTarget.closest("details");
                        if (details)
                          openOperation(
                            "delete",
                            conversation.id,
                            conversation.title,
                            details,
                          );
                      }}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      {t("conversations.delete")}
                    </button>
                  </div>
                </div>
              </details>
            </Item>
          ))}
        </Container>
      )}
      {!actionsOnly && manager.page.more && (
        <>
          <ApiFeedback error={manager.page.error} />
          <button
            type="button"
            className="sidebar-action mt-2"
            disabled={manager.page.loading}
            onClick={manager.page.more}
          >
            {t(manager.page.loading ? "api.loading" : "conversations.loadMore")}
          </button>
        </>
      )}
      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        aria-describedby={
          operation?.kind === "delete" ? descriptionId : undefined
        }
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key !== "Tab") return;
          const controls = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              "button:not(:disabled), input:not(:disabled)",
            ),
          );
          const first = controls[0];
          const last = controls.at(-1);
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
        onClose={() => {
          setOperation(null);
          // Native close events are queued. If the user has already moved to
          // another control, do not steal that focus when the event arrives.
          const active = document.activeElement;
          if (
            active &&
            active !== document.body &&
            !dialog.current?.contains(active) &&
            active !== opener.current
          )
            return;
          if (deleted.current) {
            restoreDeleteFocus.current = true;
            setClosedRevision((revision) => revision + 1);
          } else if (opener.current?.isConnected) opener.current.focus();
          else onFallbackFocus();
        }}
        className="m-auto w-[calc(100%_-_2rem)] max-w-md rounded-panel border border-line bg-surface-raised p-6 text-ink shadow-soft backdrop:bg-overlay/50"
      >
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (!operation || manager.busy) return;
            let saved: boolean;
            if (operation.kind === "rename") {
              if (!draft.trim()) return;
              saved = await manager.renameConversation(operation.id, draft);
            } else saved = await manager.deleteConversation(operation.id);
            if (saved) {
              deleted.current = operation.kind === "delete";
              dialog.current?.close();
            }
          }}
        >
          <h2 id={headingId} className="text-lg font-semibold">
            {t(
              operation?.kind === "delete"
                ? "conversations.deleteTitle"
                : "conversations.renameTitle",
            )}
          </h2>
          {operation?.kind === "delete" ? (
            <p
              id={descriptionId}
              className="mt-3 text-sm leading-6 text-muted [overflow-wrap:anywhere]"
            >
              {t("conversations.deleteDescription", { title: operation.title })}
            </p>
          ) : (
            <div className="mt-4">
              <label htmlFor={inputId} className="block text-sm text-muted">
                {t("conversations.titleLabel")}
              </label>
              <input
                ref={titleInput}
                id={inputId}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                className="mt-2 w-full rounded-control border border-input-line bg-canvas px-3 py-2 text-sm outline-focus"
                maxLength={160}
                required
              />
            </div>
          )}
          <ApiFeedback error={manager.error} />
          <div className="mt-6 flex justify-end gap-3">
            <button
              ref={cancel}
              type="button"
              className="rounded-button-md border border-line px-4 py-2 text-sm hover:bg-hover motion-safe:transition-colors"
              onClick={() => dialog.current?.close()}
            >
              {t("conversations.cancel")}
            </button>
            <button
              type="submit"
              disabled={
                manager.busy || (operation?.kind === "rename" && !draft.trim())
              }
              className="primary-button px-4 py-2 text-sm disabled:border-line disabled:bg-surface disabled:text-muted"
            >
              {t(
                operation?.kind === "delete"
                  ? "conversations.delete"
                  : "conversations.save",
              )}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
