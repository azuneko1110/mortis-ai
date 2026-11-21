import { CsrfForm, useCsrf } from "~/lib/auth/CsrfForm";
import { useEffect, useId, useRef, useState } from "react";
import { useFetcher } from "react-router";
import { useTranslation } from "react-i18next";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import type { action } from "~/routes/portraits";
import {
  portraitSlots,
  portraitUrl,
  validUpload,
  type PortraitView,
  type PortraitSlot,
  type Portrait,
  type DefaultPortraitEdit,
} from "./model";
function FilePreview({ file, alt }: { file: File; alt: string }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    if (image.current) image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <img
      ref={image}
      alt={alt}
      className="max-h-64 max-w-[180px] rounded-field object-contain"
    />
  );
}
function StoredPreview({ portrait, alt }: { portrait: Portrait; alt: string }) {
  const [missing, setMissing] = useState(false);
  const { t } = useTranslation();
  return missing ? (
    <p className="text-sm text-muted">{t("portraits.none")}</p>
  ) : (
    <img
      src={portraitUrl(portrait)}
      ref={(image) => {
        if (image?.complete && image.naturalWidth === 0) setMissing(true);
      }}
      alt={alt}
      className="max-h-64 max-w-[180px] rounded-field object-contain"
      onError={() => setMissing(true)}
    />
  );
}
function ImageChooser({
  file,
  onSelect,
  staged = false,
  inputRef,
}: {
  file: File | null;
  onSelect: (file: File | null) => void;
  staged?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  const { t } = useTranslation();
  const errorId = useId();
  const [invalid, setInvalid] = useState(false);
  return (
    <div className="space-y-2">
      <label className="secondary-button relative min-h-11 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-soft">
        {t("portraits.choose")}
        <input
          ref={inputRef}
          name="file"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          required={!staged}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          onChange={(event) => {
            const next = event.currentTarget.files?.[0];
            if (!next) return;
            const valid =
              validUpload(next) &&
              (!staged ||
                !next.type ||
                ["image/png", "image/jpeg", "image/webp"].includes(next.type));
            setInvalid(!valid);
            onSelect(valid ? next : null);
            if (staged) event.currentTarget.value = "";
          }}
        />
      </label>
      {file && <p className="break-all text-xs text-muted">{file.name}</p>}
      {invalid && (
        <p id={errorId} role="alert">
          {t("portraits.invalid")}
        </p>
      )}
    </div>
  );
}

function DefaultSlotEditor({
  portrait,
  edit,
  onChange,
}: {
  portrait?: Portrait;
  edit: DefaultPortraitEdit;
  onChange: (next: DefaultPortraitEdit) => void;
}) {
  const { t } = useTranslation();
  const chooser = useRef<HTMLInputElement>(null);
  const file = edit instanceof File ? edit : null;
  const alt = t("portraits.previewAlt", {
    expression: t("portraits.slots.DEFAULT"),
  });
  return (
    <section
      aria-label={t("portraits.slots.DEFAULT")}
      className="portrait-slot grid gap-4 rounded-field border border-line p-4 sm:grid-cols-[180px_minmax(0,1fr)]"
    >
      <h3 className="text-sm font-medium sm:col-span-2">
        {t("portraits.slots.DEFAULT")}
      </h3>
      <div className="flex min-h-24 items-center justify-center">
        {file ? (
          <FilePreview file={file} alt={t("portraits.pendingAlt")} />
        ) : portrait && edit !== "remove" ? (
          <StoredPreview key={portrait.id} portrait={portrait} alt={alt} />
        ) : (
          <p className="text-sm text-muted">{t("portraits.emptyPreview")}</p>
        )}
      </div>
      <div className="min-w-0 space-y-3">
        <ImageChooser
          file={file}
          onSelect={onChange}
          staged
          inputRef={chooser}
        />
        {(file || (portrait && edit !== "remove")) && (
          <button
            type="button"
            className="secondary-button character-delete-action min-h-11"
            onClick={() => {
              onChange(portrait ? "remove" : null);
              chooser.current?.focus();
            }}
          >
            {t("portraits.remove")}
          </button>
        )}
        <p className="text-sm text-muted">{t("portraits.saveHint")}</p>
      </div>
    </section>
  );
}
function SlotEditor({
  id,
  slot,
  portrait,
}: {
  id: string;
  slot: PortraitSlot;
  portrait?: Portrait;
}) {
  const { t } = useTranslation();
  const upload = useFetcher<typeof action>();
  const remove = useFetcher<typeof action>();
  const busy = upload.state !== "idle" || remove.state !== "idle";
  const [file, setFile] = useState<File | null>(null);
  const dialog = useRef<HTMLDialogElement>(null),
    opener = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  useEffect(() => {
    if (upload.state === "idle") pending.current = false;
  }, [upload.state, upload.data]);
  useEffect(() => {
    if (remove.data?.ok) {
      dialog.current?.close();
      opener.current?.focus();
    }
  }, [remove.data]);
  const source = portrait ? portraitUrl(portrait) : null;
  return (
    <section
      aria-label={t(`portraits.slots.${slot}`)}
      className="portrait-slot grid gap-4 rounded-field border border-line p-4 sm:grid-cols-[180px_minmax(0,1fr)]"
    >
      <h3 className="text-sm font-medium sm:col-span-2">
        {t(`portraits.slots.${slot}`)}
      </h3>
      <div className="flex min-h-24 items-center justify-center">
        {file ? (
          <FilePreview
            file={file}
            alt={t("portraits.previewAlt", {
              expression: t(`portraits.slots.${slot}`),
            })}
          />
        ) : portrait && source ? (
          <StoredPreview
            portrait={portrait}
            alt={t("portraits.previewAlt", {
              expression: t(`portraits.slots.${slot}`),
            })}
          />
        ) : (
          <p className="text-sm text-muted">{t("portraits.none")}</p>
        )}
      </div>
      <div className="min-w-0 space-y-3">
        <CsrfForm
          fetcher={upload}
          method="post"
          encType="multipart/form-data"
          action={`/resources/portraits/${id}/${slot}`}
          onSubmit={(event) => {
            if (busy || pending.current) {
              event.preventDefault();
              return;
            }
            pending.current = true;
          }}
          className="space-y-2"
        >
          <fieldset disabled={busy} className="contents">
            <ImageChooser file={file} onSelect={setFile} />
          </fieldset>
          <button
            type="submit"
            disabled={busy || !file}
            className="secondary-button"
          >
            {t(
              busy
                ? "portraits.uploading"
                : portrait
                  ? "portraits.replace"
                  : "portraits.upload",
            )}
          </button>
        </CsrfForm>
        <ApiFeedback error={upload.data?.error} />
        <ApiFeedback error={remove.data?.error} />
        {upload.data?.ok && (
          <p role="status" className="text-sm">
            {t("portraits.saved")}
          </p>
        )}
        {portrait && (
          <button
            ref={opener}
            type="button"
            className="secondary-button character-delete-action min-h-11"
            disabled={busy}
            onClick={() => dialog.current?.showModal()}
          >
            {t("portraits.remove")}
          </button>
        )}
        <dialog
          ref={dialog}
          aria-label={t("portraits.confirmTitle")}
          onClose={() => opener.current?.focus()}
          className="m-auto rounded-panel border border-line bg-surface-raised p-6 text-ink backdrop:bg-overlay/50"
        >
          <ApiFeedback error={remove.data?.error} />
          <p className="mb-4">{t("portraits.confirmTitle")}</p>
          <div className="flex gap-3">
            <button
              type="button"
              autoFocus
              className="secondary-button"
              onClick={() => dialog.current?.close()}
            >
              {t("characters.cancel")}
            </button>
            <CsrfForm
              fetcher={remove}
              method="post"
              action={`/resources/portraits/${id}/${slot}`}
            >
              <input type="hidden" name="intent" value="delete" />
              <button className="primary-button px-4 py-2" disabled={busy}>
                {t("portraits.confirm")}
              </button>
            </CsrfForm>
          </div>
        </dialog>
      </div>
    </section>
  );
}
export function PortraitEditor({
  id,
  view,
  confirmedPortrait,
  edit,
  onChange,
}: {
  id: string;
  view: PortraitView | null;
  confirmedPortrait?: Portrait | null;
  edit: DefaultPortraitEdit;
  onChange: (edit: DefaultPortraitEdit) => void;
}) {
  const { t } = useTranslation();
  const defaultPortrait =
    confirmedPortrait !== undefined
      ? confirmedPortrait
      : view?.portraits.find((p) => p.expression === "DEFAULT");
  const settings = useFetcher<typeof action>();
  const { token } = useCsrf();
  const [optimistic, setOptimistic] = useState<{
    enabled: boolean;
    previous: typeof settings.data;
  } | null>(null);
  return (
    <section aria-label={t("portraits.title")} className="space-y-4">
      <h2 className="text-lg font-medium">{t("portraits.title")}</h2>
      <p className="text-sm text-muted">{t("portraits.hint")}</p>
      {view && (
        <p role="status" className="text-xs text-muted">
          {t("portraits.count", {
            count:
              view.portraits.filter((p) => p.expression !== "DEFAULT").length +
              (defaultPortrait ? 1 : 0),
          })}
        </p>
      )}
      {!view ? (
        <p role="alert">{t("portraits.unavailable")}</p>
      ) : (
        <>
          <DefaultSlotEditor
            portrait={defaultPortrait ?? undefined}
            edit={edit}
            onChange={onChange}
          />
          <p className="text-sm text-muted">
            {t("characters.editor.mediaSaved")}
          </p>
          <CsrfForm
            fetcher={settings}
            method="post"
            action={`/resources/portraits/${id}/DEFAULT`}
          >
            <input type="hidden" name="intent" value="settings" />
            <label className="flex min-h-12 items-center justify-between gap-4 text-sm">
              <span>
                <span className="block font-medium">
                  {t("portraits.enabled")}
                </span>
                <span className="mt-1 block text-muted">
                  {t("portraits.fallback")}
                </span>
              </span>
              <input
                type="checkbox"
                checked={
                  optimistic &&
                  (settings.state !== "idle" ||
                    settings.data === optimistic.previous)
                    ? optimistic.enabled
                    : view.expressionVariantsEnabled
                }
                disabled={settings.state !== "idle" || !token}
                onChange={(event) => {
                  setOptimistic({
                    enabled: event.target.checked,
                    previous: settings.data,
                  });
                  void settings.submit(
                    {
                      _csrf: token!,
                      intent: "settings",
                      enabled: String(event.target.checked),
                    },
                    {
                      method: "post",
                      action: `/resources/portraits/${id}/DEFAULT`,
                    },
                  );
                }}
              />
            </label>
          </CsrfForm>
          <ApiFeedback error={settings.data?.error} />
          {view.expressionVariantsEnabled && (
            <div className="space-y-4">
              {portraitSlots
                .filter((s) => s !== "DEFAULT")
                .map((slot) => {
                  const portrait = view.portraits.find(
                    (p) => p.expression === slot,
                  );
                  return (
                    <SlotEditor
                      key={portrait?.id ?? slot}
                      id={id}
                      slot={slot}
                      portrait={portrait}
                    />
                  );
                })}
            </div>
          )}
        </>
      )}
    </section>
  );
}
