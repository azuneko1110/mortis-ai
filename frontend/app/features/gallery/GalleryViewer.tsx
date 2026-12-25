import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { ChevronLeft, ChevronRight, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import type { UiError } from "~/lib/api/types";
import { galleryImageUrl, type GalleryImage } from "./model";

interface ViewerProps {
  image: GalleryImage;
  /** "3 / 88", or null for an image outside the loaded pages. */
  position: string | null;
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
  onClose: () => void;
  onDelete: () => Promise<UiError | null>;
}

/** Full-window viewer. The dialog stays open while the image changes. */
export function GalleryViewer(props: ViewerProps) {
  const { image, position, onPrevious, onNext, onClose, onDelete } = props;
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiError | null>(null);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  async function confirmDelete() {
    setBusy(true);
    const failure = await onDelete();
    setBusy(false);
    setError(failure);
    if (!failure) setConfirming(false);
  }

  return (
    <dialog
      ref={dialog}
      aria-label={t("gallery.viewer")}
      className="gallery-viewer"
      onCancel={(event) => {
        event.preventDefault();
        if (busy) return;
        if (confirming) setConfirming(false);
        else onClose();
      }}
      onKeyDown={(event) => {
        if (confirming || event.altKey || event.ctrlKey || event.metaKey)
          return;
        if (event.key === "ArrowLeft") onPrevious?.();
        else if (event.key === "ArrowRight") onNext?.();
      }}
    >
      {/* Keeps focus inside the confirmation while it is open. */}
      <div inert={confirming} className="h-full">
        <Stage
          key={image.id}
          image={image}
          onPrevious={onPrevious}
          onNext={onNext}
        />
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between p-3 sm:p-4">
          <button
            type="button"
            autoFocus
            className="gallery-control"
            aria-label={t("gallery.close")}
            onClick={onClose}
          >
            <X size={20} aria-hidden="true" />
          </button>
          <div className="flex items-center gap-3">
            {position && (
              <span
                aria-live="polite"
                className="rounded-round bg-black/50 px-3 py-1 text-xs font-medium tabular-nums text-white"
              >
                {position}
              </span>
            )}
            {image.canDelete && (
              <button
                type="button"
                className="gallery-control"
                aria-label={t("gallery.delete")}
                onClick={() => {
                  setError(null);
                  setConfirming(true);
                }}
              >
                <Trash2 size={18} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
        {onPrevious && (
          <button
            type="button"
            className="gallery-control absolute left-3 top-1/2 -translate-y-1/2 max-sm:hidden sm:left-4"
            aria-label={t("gallery.previous")}
            onClick={onPrevious}
          >
            <ChevronLeft size={22} aria-hidden="true" />
          </button>
        )}
        {onNext && (
          <button
            type="button"
            className="gallery-control absolute right-3 top-1/2 -translate-y-1/2 max-sm:hidden sm:right-4"
            aria-label={t("gallery.next")}
            onClick={onNext}
          >
            <ChevronRight size={22} aria-hidden="true" />
          </button>
        )}
      </div>
      {confirming && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60 p-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="gallery-delete-title"
            aria-describedby="gallery-delete-description"
            className="w-full max-w-sm rounded-panel border border-line bg-surface-raised p-6 text-ink"
          >
            <h2 id="gallery-delete-title" className="text-lg font-semibold">
              {t("gallery.deleteTitle")}
            </h2>
            <p
              id="gallery-delete-description"
              className="mt-3 text-sm leading-6 text-muted"
            >
              {t("gallery.deleteDescription")}
            </p>
            <ApiFeedback error={error} />
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                autoFocus
                className="secondary-button"
                disabled={busy}
                onClick={() => setConfirming(false)}
              >
                {t("gallery.cancel")}
              </button>
              <button
                type="button"
                className="character-delete-action secondary-button font-semibold"
                disabled={busy}
                onClick={() => void confirmDelete()}
              >
                {t(busy ? "gallery.deleting" : "gallery.delete")}
              </button>
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}

/** One image: fitted to the window, or at 100% and draggable. */
function Stage({
  image,
  onPrevious,
  onNext,
}: Pick<ViewerProps, "image" | "onPrevious" | "onNext">) {
  const { t } = useTranslation();
  const stage = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(
    "loading",
  );
  const [zoomable, setZoomable] = useState(false);
  // The clicked point, as a fraction of the image; null while fitted.
  const [zoom, setZoom] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const dragged = useRef(false);
  const touch = useRef<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const element = stage.current!;
    if (zoom) {
      element.scrollLeft = zoom.x * image.width - element.clientWidth / 2;
      element.scrollTop = zoom.y * image.height - element.clientHeight / 2;
      return;
    }
    const measure = () =>
      setZoomable((picture.current?.clientWidth ?? image.width) < image.width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [zoom, image.width, image.height]);

  function toggle(event: MouseEvent<HTMLButtonElement>) {
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    if (zoom) return setZoom(null);
    if (!zoomable) return;
    const box = event.currentTarget.getBoundingClientRect();
    // Keyboard activation has no pointer position.
    setZoom(
      event.detail === 0
        ? { x: 0.5, y: 0.5 }
        : {
            x: (event.clientX - box.left) / box.width,
            y: (event.clientY - box.top) / box.height,
          },
    );
  }

  function move(event: PointerEvent) {
    if (!drag.current) return;
    const dx = event.clientX - drag.current.x;
    const dy = event.clientY - drag.current.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) dragged.current = true;
    stage.current!.scrollLeft = drag.current.left - dx;
    stage.current!.scrollTop = drag.current.top - dy;
  }

  return (
    <div
      ref={stage}
      className={`gallery-stage ${zoom ? "overflow-auto" : "overflow-hidden"}`}
      // Touch already scrolls natively; only the mouse needs drag panning.
      onPointerDown={(event) => {
        dragged.current = false;
        if (!zoom || event.pointerType !== "mouse" || event.button !== 0)
          return;
        drag.current = {
          x: event.clientX,
          y: event.clientY,
          left: stage.current!.scrollLeft,
          top: stage.current!.scrollTop,
        };
      }}
      onPointerMove={move}
      onPointerUp={() => (drag.current = null)}
      onPointerLeave={() => (drag.current = null)}
      onTouchStart={(event) => {
        touch.current =
          zoom || event.touches.length !== 1
            ? null
            : { x: event.touches[0].clientX, y: event.touches[0].clientY };
      }}
      onTouchEnd={(event) => {
        if (!touch.current) return;
        const dx = event.changedTouches[0].clientX - touch.current.x;
        const dy = event.changedTouches[0].clientY - touch.current.y;
        touch.current = null;
        if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        if (dx < 0) onNext?.();
        else onPrevious?.();
      }}
    >
      {status === "failed" ? (
        <p role="alert" className="m-auto border-0 text-sm text-white/80">
          {t("gallery.imageFailed")}
        </p>
      ) : (
        <button
          type="button"
          className={`m-auto block shrink-0 rounded-xl ${zoom ? "cursor-grab active:cursor-grabbing" : zoomable ? "cursor-zoom-in" : "cursor-default!"}`}
          aria-label={t(zoom ? "gallery.fit" : "gallery.actualSize")}
          aria-disabled={!zoom && !zoomable}
          onClick={toggle}
        >
          <img
            ref={picture}
            src={galleryImageUrl(image.id)}
            alt={t("gallery.image")}
            width={image.width}
            height={image.height}
            draggable={false}
            onLoad={() => setStatus("ready")}
            onError={() => setStatus("failed")}
            className={
              zoom ? "block max-w-none" : "gallery-fitted block rounded-xl"
            }
            style={{
              aspectRatio: `${image.width} / ${image.height}`,
              width: zoom
                ? image.width
                : `min(${image.width}px, 100vw - var(--gallery-inset-x), (100dvh - 8rem) * ${image.width / image.height})`,
              height: "auto",
              // The cached thumbnail shows until the original has arrived.
              background:
                status === "loading"
                  ? `center / 100% 100% url("${galleryImageUrl(image.id, true)}")`
                  : undefined,
            }}
          />
        </button>
      )}
    </div>
  );
}
