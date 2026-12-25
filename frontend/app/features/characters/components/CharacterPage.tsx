import { useEffect, useId, useRef, type ReactNode } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";

export function CharacterPage({
  title,
  aside,
  wide = false,
  children,
}: {
  title: string;
  /** Tabs or an action beside the title. */
  aside?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section
      aria-labelledby={id}
      className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-9 md:pb-9 md:pt-2"
    >
      <div
        className={`mx-auto w-full ${wide ? "max-w-[1360px]" : "max-w-5xl"}`}
      >
        <div className="mb-6 flex flex-wrap items-center gap-x-7 gap-y-4">
          <h1
            ref={heading}
            id={id}
            tabIndex={-1}
            className="page-title min-w-0 break-words outline-none"
          >
            {title}
          </h1>
          {aside}
        </div>
        {children}
      </div>
    </section>
  );
}

export function CharacterNotFound() {
  const { t } = useTranslation();
  return (
    <CharacterPage title={t("characters.notFound")}>
      <p className="text-sm text-muted">
        {t("characters.notFoundDescription")}
      </p>
      <Link
        to="/characters"
        className="mt-6 inline-block text-link underline underline-offset-4"
      >
        {t("characters.backToLibrary")}
      </Link>
    </CharacterPage>
  );
}
