import { useEffect, useId, useRef, type ReactNode } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";

export function CharacterPage({
  title,
  children,
}: {
  title: string;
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
      className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8 sm:py-8"
    >
      <div className="mx-auto w-full max-w-5xl">
        <h1
          ref={heading}
          id={id}
          tabIndex={-1}
          className="mb-6 break-words text-2xl font-semibold tracking-tight outline-none"
        >
          {title}
        </h1>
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
        className="mt-6 inline-block text-focus underline underline-offset-4"
      >
        {t("characters.backToLibrary")}
      </Link>
    </CharacterPage>
  );
}
