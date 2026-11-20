import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Select } from "~/components/common/Select";
import { CsrfForm as Form } from "~/lib/auth/CsrfForm";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import type { UiError } from "~/lib/api/types";
import { categories, memoryContentLimit, type Memory } from "./model";

export function MemoryForm({
  item,
  busy,
  cancel,
  error,
  indexOnSave,
  atCapacity = false,
}: {
  item?: Memory;
  busy: boolean;
  cancel: () => void;
  error?: UiError;
  indexOnSave: boolean;
  atCapacity?: boolean;
}) {
  const { t } = useTranslation();
  const id = item?.id ?? "new";
  const [invalid, setInvalid] = useState(false);
  return (
    <Form method="post" preventScrollReset className="grid gap-5">
      <input type="hidden" name="intent" value="save" />
      <input type="hidden" name="memoryId" value={item?.id ?? ""} />
      <input
        type="hidden"
        name="conversationId"
        value={item?.conversationId ?? ""}
      />
      <div>
        <label className="memory-label" htmlFor={`category-${id}`}>
          {t("memories.category")}
        </label>
        <Select
          id={`category-${id}`}
          name="category"
          autoFocus={!!item}
          defaultValue={item?.category ?? "USER_PREFERENCE"}
          disabled={busy}
          className="w-full sm:max-w-sm"
        >
          {categories.map((category) => (
            <option key={category} value={category}>
              {t(`memories.categories.${category}`)}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label className="memory-label" htmlFor={`content-${id}`}>
          {t("memories.content")}
        </label>
        <textarea
          id={`content-${id}`}
          name="content"
          required
          rows={4}
          maxLength={memoryContentLimit}
          defaultValue={item?.content ?? ""}
          readOnly={busy}
          className="memory-field block resize-y"
          aria-invalid={invalid || undefined}
          aria-describedby={`help-${id}${invalid ? " invalid-" + id : ""}`}
          onInvalid={() => setInvalid(true)}
          onInput={(event) => {
            const input = event.currentTarget;
            input.setCustomValidity(
              input.value && !input.value.trim() ? t("memories.required") : "",
            );
            if (input.validity.valid) setInvalid(false);
          }}
        />
        <p
          id={`help-${id}`}
          className="mt-2 text-sm leading-6 text-text-secondary"
        >
          {t("memories.contentHelp", { limit: memoryContentLimit })}
          {indexOnSave && " " + t("memories.indexOnSave")}
        </p>
        {invalid && (
          <p
            role="alert"
            id={`invalid-${id}`}
            className="mt-1 text-sm text-danger"
          >
            {t("memories.required")}
          </p>
        )}
        <ApiFeedback error={error} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button
          className={
            item
              ? "secondary-button brand-outline-button min-h-11 gap-2"
              : "primary-button brand-button inline-flex min-h-11 items-center justify-center gap-2 px-4 py-2 text-sm font-medium"
          }
          disabled={busy || atCapacity}
        >
          {t(item ? "memories.save" : "memories.add")}
        </button>
        <button
          type="button"
          className="secondary-button brand-outline-button min-h-11 gap-2"
          onClick={cancel}
          disabled={busy}
        >
          {t("characters.cancel")}
        </button>
      </div>
    </Form>
  );
}
