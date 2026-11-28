import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { CsrfForm as Form } from "~/lib/auth/CsrfForm";
import type { LoreEntry } from "./model";

/** Saved lore entries with their edit, enable/disable and delete actions. */
export function LoreEntryList({
  entries,
  busy,
  editingId,
  onEdit,
  onToggle,
  onDelete,
}: {
  entries: LoreEntry[];
  busy: boolean;
  editingId: string | undefined;
  onEdit: (entry: LoreEntry, trigger: HTMLButtonElement) => void;
  onToggle: (event: FormEvent<HTMLFormElement>) => void;
  onDelete: (entry: LoreEntry, trigger: HTMLButtonElement) => void;
}) {
  const { t } = useTranslation();
  return (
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
            {t(`lore.modes.${entry.activationMode}`)} · {t("lore.priority")}:{" "}
            {entry.priority}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className="secondary-button brand-outline-button min-h-11"
              disabled={busy}
              aria-expanded={editingId === entry.id}
              onClick={(e) => onEdit(entry, e.currentTarget)}
            >
              {t("lore.edit")}
            </button>
            <Form method="post" preventScrollReset onSubmit={onToggle}>
              <input type="hidden" name="intent" value="toggle" />
              <input type="hidden" name="entryId" value={entry.id} />
              <input type="hidden" name="version" value={entry.version} />
              <input
                type="hidden"
                name="enabled"
                value={String(!entry.enabled)}
              />
              <button
                className="secondary-button brand-outline-button min-h-11"
                disabled={busy || editingId === entry.id}
              >
                {t(entry.enabled ? "lore.disable" : "lore.enable")}
              </button>
            </Form>
            <button
              className="secondary-button destructive-outline-button min-h-11"
              disabled={busy}
              onClick={(event) => onDelete(entry, event.currentTarget)}
            >
              {t("lore.delete")}
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}
