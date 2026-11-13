import { ArrowUpRight, Sparkles, UsersRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

export function WelcomeScreen() {
  const { t } = useTranslation();
  return (
    <section
      aria-labelledby="welcome-title"
      className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center px-5 pb-10 pt-10 text-center sm:px-8 sm:pt-14"
    >
      <div className="mb-6 flex size-14 items-center justify-center rounded-panel border border-line bg-surface text-focus">
        <Sparkles size={26} strokeWidth={1.5} aria-hidden="true" />
      </div>
      <p className="mb-3 text-[10px] font-medium tracking-[0.2em] text-muted sm:text-xs">
        {t("welcome.eyebrow")}
      </p>
      <h1
        id="welcome-title"
        className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl"
      >
        {t("welcome.title")}
      </h1>
      <p className="mt-4 max-w-md text-sm leading-7 text-muted sm:text-base">
        {t("welcome.description")}
      </p>
      <div className="mt-10 w-full rounded-panel border border-line bg-surface-raised p-5 text-left sm:mt-12 sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-xs font-medium text-muted">
            <UsersRound size={16} aria-hidden="true" />
            {t("welcome.characterLabel")}
          </span>
          <span className="shrink-0 rounded-full bg-surface px-2.5 py-1 text-[10px] text-muted">
            {t("characters.localOnly")}
          </span>
        </div>
        <h2 className="mt-5 text-base font-medium text-ink">
          {t("welcome.characterTitle")}
        </h2>
        <p className="mt-2 max-w-md text-sm leading-6 text-muted">
          {t("welcome.characterDescription")}
        </p>
        <Link
          to="/characters"
          className="mt-5 flex items-center gap-2 text-sm text-focus disabled:cursor-not-allowed"
        >
          {t("welcome.chooseCharacter")}
          <ArrowUpRight size={15} aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}
