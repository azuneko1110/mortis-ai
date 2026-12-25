import { resourceFetch } from "~/lib/auth/response.client";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { exportBlob } from "./download";
import { exportFilename } from "./model";
export function ConversationExportButtons({ id }: { id: string }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function download(format: "markdown" | "json") {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setFailed(false);
    try {
      const response = await resourceFetch(
        `/resources/conversations/${id}/export?format=${format}`,
        { signal: controller.signal },
      );
      const blob = await exportBlob(response, format);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob),
        anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = exportFilename(id, format);
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <div role="group" aria-label={t("archive.export")}>
      {(["markdown", "json"] as const).map((format) => (
        <button
          key={format}
          type="button"
          disabled={busy}
          onClick={() => void download(format)}
          className="block w-full rounded-button-md px-3 py-2 text-left text-sm hover:bg-hover max-md:min-h-11"
        >
          {t(format === "json" ? "archive.json" : "archive.markdown")}
        </button>
      ))}
      {busy && (
        <p role="status" className="px-3 text-xs">
          {t("archive.exporting")}
        </p>
      )}
      {failed && (
        <p role="alert" className="px-3 text-xs">
          {t("archive.exportError")}
        </p>
      )}
    </div>
  );
}
