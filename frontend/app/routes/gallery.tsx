import type { Route } from "./+types/gallery";
import { useEffect, useRef } from "react";
import {
  useLocation,
  useNavigate,
  useSearchParams,
  type ShouldRevalidateFunction,
} from "react-router";
import { Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { GalleryGrid } from "~/features/gallery/GalleryGrid";
import { GalleryViewer } from "~/features/gallery/GalleryViewer";
import { galleryTypes } from "~/features/gallery/model";
import { useGallery } from "~/features/gallery/useGallery";
import { loadGallery } from "~/lib/api/gallery.server";
import { isId } from "~/lib/api/models";
import { visitorLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";

export function loader({ request }: Route.LoaderArgs) {
  return visitorLoader(request, async (client, account) => {
    const imageId = new URL(request.url).searchParams.get("image");
    return {
      canUpload: account !== null && account.role !== "GUEST",
      page: await loadGallery(
        client,
        isId(imageId) ? { imageId } : {},
        request.signal,
      ),
    };
  });
}

// Opening, switching and closing an image only changes the query.
export const shouldRevalidate: ShouldRevalidateFunction = ({
  currentUrl,
  nextUrl,
  defaultShouldRevalidate,
}) => currentUrl.search === nextUrl.search && defaultShouldRevalidate;

export default function Gallery({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const { canUpload, page } = loaderData;
  const gallery = useGallery(page);
  const picker = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const { items, more, error } = gallery;

  const selectedId = params.get("image");
  const index = items.findIndex((item) => item.id === selectedId);
  const selected =
    index >= 0
      ? items[index]
      : page.focused?.id === selectedId
        ? page.focused
        : null;

  // Load ahead of the scroll position, and ahead of the viewer near the end.
  const nearEnd = index >= 0 && index >= items.length - 3;
  useEffect(() => {
    if (!more || error) return;
    if (nearEnd) {
      void more();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void more();
      },
      // The margin only applies to the element that scrolls.
      { root: scroller.current, rootMargin: "600px" },
    );
    observer.observe(sentinel.current!);
    return () => observer.disconnect();
  }, [more, error, nearEnd]);

  useEffect(() => {
    closing.current = false;
  }, [location]);

  function show(id: string) {
    void navigate(`/gallery?image=${id}`, {
      replace: true,
      state: location.state,
      preventScrollReset: true,
    });
  }

  function close() {
    // History steps finish later; a second close must not leave the gallery.
    if (closing.current) return;
    closing.current = true;
    // Undo the step that opened the viewer; a direct link has none.
    if ((location.state as { fromGallery?: boolean } | null)?.fromGallery)
      void navigate(-1);
    else void navigate("/gallery", { replace: true, preventScrollReset: true });
  }

  const step = (offset: number) => {
    const target = index < 0 ? undefined : items[index + offset];
    return target ? () => show(target.id) : null;
  };

  return (
    <section
      ref={scroller}
      aria-labelledby="gallery-title"
      className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8 sm:py-8"
    >
      <div className="mx-auto w-full max-w-[1600px]">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1
              id="gallery-title"
              className="text-2xl font-semibold tracking-tight"
            >
              {t("gallery.title")}
            </h1>
            <p className="mt-1 text-sm text-muted">
              {t("gallery.count", { count: gallery.total })}
            </p>
            {canUpload && (
              <p className="mt-1 text-sm text-muted">
                {t("gallery.publicNotice")}
              </p>
            )}
          </div>
          {canUpload && (
            <>
              <input
                ref={picker}
                type="file"
                multiple
                hidden
                accept={galleryTypes.join(",")}
                data-testid="gallery-input"
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])];
                  event.target.value = "";
                  void gallery.upload(files);
                }}
              />
              <button
                type="button"
                className="secondary-button gap-2"
                disabled={gallery.progress !== null}
                onClick={() => picker.current?.click()}
              >
                <Upload size={16} aria-hidden="true" />
                {gallery.progress
                  ? t("gallery.uploading", {
                      current: gallery.progress.done + 1,
                      total: gallery.progress.count,
                    })
                  : t("gallery.upload")}
              </button>
            </>
          )}
        </div>
        {gallery.failures.length > 0 && (
          <ul
            role="alert"
            className="mb-4 rounded-control border border-input-line bg-surface-raised p-3 text-sm text-ink"
          >
            {gallery.failures.map((failure, i) => (
              <li key={i} className="[overflow-wrap:anywhere]">
                {t(`gallery.problems.${failure.problem}`, {
                  name: failure.name,
                })}
              </li>
            ))}
          </ul>
        )}
        {items.length === 0 ? (
          <div className="rounded-panel border border-line bg-surface-raised p-8 text-center">
            <h2 className="font-medium">{t("gallery.empty")}</h2>
            <p className="mt-2 text-sm text-muted">
              {t(
                canUpload ? "gallery.emptyDescription" : "gallery.emptyVisitor",
              )}
            </p>
          </div>
        ) : (
          <GalleryGrid items={items} />
        )}
        <ApiFeedback error={error} />
        <div ref={sentinel} />
        {more && (
          <button
            type="button"
            className="secondary-button mt-6"
            disabled={gallery.loading}
            onClick={() => void more()}
          >
            {t(gallery.loading ? "api.loading" : "gallery.loadMore")}
          </button>
        )}
      </div>
      {selected && (
        <GalleryViewer
          image={selected}
          position={index < 0 ? null : `${index + 1} / ${gallery.total}`}
          onPrevious={step(-1)}
          onNext={step(1)}
          onClose={close}
          onDelete={async () => {
            const neighbour = items[index + 1] ?? items[index - 1];
            const failure = await gallery.remove(selected.id);
            if (failure) return failure;
            if (index >= 0 && neighbour) show(neighbour.id);
            else close();
            return null;
          }}
        />
      )}
    </section>
  );
}
