import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pencil, Trash2 } from "lucide-react";
import { CsrfForm as Form } from "~/lib/auth/CsrfForm";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import type { UiError } from "~/lib/api/types";
import { MemoryForm } from "./MemoryForm";
import type { Memory } from "./model";

export function MemoryItem({
  item,
  busy,
  saveError,
  deleteError,
  indexOnSave,
}: {
  item: Memory;
  busy: boolean;
  saveError?: UiError;
  deleteError?: UiError;
  indexOnSave: boolean;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const restoreEditFocus = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <li className="min-w-0 border-t border-border-subtle py-5 last:pb-0">
      <p className="mb-2 text-sm font-medium text-text-secondary">
        {t(`memories.categories.${item.category}`)} ·{" "}
        {t(`memories.sources.${item.source}`)}
      </p>
      {editing ? (
        <MemoryForm
          item={item}
          busy={busy}
          error={saveError}
          indexOnSave={indexOnSave}
          cancel={() => setEditing(false)}
        />
      ) : (
        <>
          <p className="whitespace-pre-wrap leading-7 text-text-primary [overflow-wrap:anywhere]">
            {item.content}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              id={`edit-${item.id}`}
              ref={(node) => {
                if (node && restoreEditFocus.current) {
                  node.focus();
                  restoreEditFocus.current = false;
                }
              }}
              type="button"
              className="secondary-button brand-outline-button min-h-11 gap-2"
              disabled={busy}
              onClick={() => {
                restoreEditFocus.current = true;
                setEditing(true);
              }}
            >
              <Pencil size={15} aria-hidden="true" />
              {t("memories.edit")}
            </button>
            <button
              ref={opener}
              type="button"
              className="secondary-button destructive-outline-button min-h-11 gap-2"
              disabled={busy}
              onClick={() => {
                dialog.current?.showModal();
                dialog.current
                  ?.querySelector<HTMLButtonElement>("button")
                  ?.focus();
              }}
            >
              <Trash2 size={15} aria-hidden="true" />
              {t("memories.delete")}
            </button>
          </div>
        </>
      )}
      <dialog
        ref={dialog}
        aria-labelledby={`delete-${item.id}`}
        className="m-auto w-[calc(100%_-_2rem)] max-w-md rounded-card border border-border-subtle bg-card p-5 text-text-primary shadow-soft backdrop:bg-overlay/50"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key !== "Tab") return;
          const buttons = dialog.current?.querySelectorAll<HTMLButtonElement>(
            "button:not(:disabled)",
          );
          if (!buttons?.length) return;
          const first = buttons[0],
            last = buttons[buttons.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }}
        onClose={() => opener.current?.focus()}
      >
        <h2 id={`delete-${item.id}`} className="text-lg font-semibold">
          {t("memories.deleteTitle")}
        </h2>
        <ApiFeedback error={deleteError} />
        <p className="my-4 text-sm leading-6 text-text-secondary">
          {t("memories.deleteDescription")}
        </p>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            className="secondary-button brand-outline-button min-h-11 gap-2"
            onClick={() => dialog.current?.close()}
          >
            {t("characters.cancel")}
          </button>
          <Form method="post" preventScrollReset>
            <input type="hidden" name="intent" value="delete" />
            <input type="hidden" name="memoryId" value={item.id} />
            <button
              id={`confirm-${item.id}`}
              className="secondary-button destructive-outline-button min-h-11"
              disabled={busy}
            >
              {t("memories.confirmDelete")}
            </button>
          </Form>
        </div>
      </dialog>
    </li>
  );
}
