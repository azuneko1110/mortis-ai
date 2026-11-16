import { CsrfForm, useCsrf } from "~/lib/auth/CsrfForm";
import { useEffect, useRef, useState } from "react";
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
      className="max-h-48 max-w-full rounded-control object-contain"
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
      className="max-h-48 max-w-full rounded-control object-contain"
      onError={() => setMissing(true)}
    />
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
  const [file, setFile] = useState<File | null>(null),
    [invalid, setInvalid] = useState(false);
  const input = useRef<HTMLInputElement>(null),
    dialog = useRef<HTMLDialogElement>(null),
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
      className="space-y-3 rounded-control border border-line p-3"
    >
      <h3 className="text-sm font-medium">{t(`portraits.slots.${slot}`)}</h3>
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
        <label className="block text-sm">
          {t("portraits.choose")}
          <input
            ref={input}
            name="file"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            required
            disabled={busy}
            className="mt-2 block max-w-full text-sm"
            onChange={(event) => {
              const next = event.target.files?.[0] ?? null;
              setInvalid(!!next && !validUpload(next));
              setFile(next && validUpload(next) ? next : null);
              pending.current = false;
            }}
          />
        </label>
        <button
          type="submit"
          disabled={busy || !file || invalid}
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
      {invalid && <p role="alert">{t("portraits.invalid")}</p>}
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
          className="secondary-button"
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
    </section>
  );
}
export function PortraitEditor({
  id,
  view,
}: {
  id: string;
  view: PortraitView | null;
}) {
  const { t } = useTranslation();
  const settings = useFetcher<typeof action>();
  const { token } = useCsrf();
  const [optimistic, setOptimistic] = useState<{
    enabled: boolean;
    previous: typeof settings.data;
  } | null>(null);
  return (
    <section
      aria-label={t("portraits.title")}
      className="mt-8 max-w-2xl space-y-4 rounded-panel border border-line p-4"
    >
      <h2 className="text-lg font-medium">{t("portraits.title")}</h2>
      <p className="text-sm text-muted">{t("portraits.hint")}</p>
      {view && (
        <p role="status" className="text-xs text-muted">
          {t("portraits.count", { count: view.portraits.length })}
        </p>
      )}
      {!view ? (
        <p role="alert">{t("portraits.unavailable")}</p>
      ) : (
        <>
          <SlotEditor
            key={
              view.portraits.find((p) => p.expression === "DEFAULT")?.id ??
              "DEFAULT"
            }
            id={id}
            slot="DEFAULT"
            portrait={view.portraits.find((p) => p.expression === "DEFAULT")}
          />
          <CsrfForm
            fetcher={settings}
            method="post"
            action={`/resources/portraits/${id}/DEFAULT`}
          >
            <input type="hidden" name="intent" value="settings" />
            <label className="flex items-center gap-2 text-sm">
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
              {t("portraits.enabled")}
            </label>
          </CsrfForm>
          <ApiFeedback error={settings.data?.error} />
          <p className="text-sm text-muted">{t("portraits.fallback")}</p>
          {view.expressionVariantsEnabled && (
            <div className="grid gap-3 sm:grid-cols-2">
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
