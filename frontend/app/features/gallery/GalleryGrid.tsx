import { useLayoutEffect, useRef, useState } from "react";
import { ImageOff } from "lucide-react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import {
  columnCount,
  dealColumns,
  galleryImageUrl,
  type GalleryImage,
} from "./model";

export function GalleryGrid({ items }: { items: GalleryImage[] }) {
  const grid = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(4);
  useLayoutEffect(() => {
    const element = grid.current!;
    const measure = () => setCount(columnCount(element.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={grid} className="flex gap-3 sm:gap-4" data-testid="gallery-grid">
      {dealColumns(items, count).map((column, c) => (
        <div key={c} className="flex min-w-0 flex-1 flex-col gap-3 sm:gap-4">
          {column.map(({ item, index }) => (
            <Thumbnail key={item.id} image={item} index={index} />
          ))}
        </div>
      ))}
    </div>
  );
}

function Thumbnail({ image, index }: { image: GalleryImage; index: number }) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  return (
    <Link
      to={`/gallery?image=${image.id}`}
      state={{ fromGallery: true }}
      preventScrollReset
      data-gallery-image={image.id}
      aria-label={t("gallery.open", { index: index + 1 })}
      className="group relative block overflow-hidden rounded-2xl bg-hover shadow-soft"
      style={{ aspectRatio: `${image.width} / ${image.height}` }}
    >
      {failed ? (
        <span className="absolute inset-0 flex items-center justify-center text-muted">
          <ImageOff size={24} aria-hidden="true" />
        </span>
      ) : (
        <img
          src={galleryImageUrl(image.id, true)}
          alt=""
          width={image.width}
          height={image.height}
          loading={index < 10 ? "eager" : "lazy"}
          decoding="async"
          onError={() => setFailed(true)}
          className="block size-full object-cover motion-safe:transition-transform motion-safe:duration-500 motion-safe:group-hover:scale-[1.03]"
        />
      )}
    </Link>
  );
}
