import { ArrowUpRight, UsersRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

export function WelcomeScreen() {
  const { t } = useTranslation();
  return (
    <section
      aria-labelledby="companion-title"
      className="mx-auto mt-auto w-full max-w-3xl px-4 py-4 sm:px-8"
    >
      <div className="rounded-panel border border-line bg-surface p-5">
        <div className="flex items-center justify-between gap-3">
          <h1
            id="companion-title"
            className="flex items-center gap-2 text-base font-medium"
          >
            <UsersRound size={16} aria-hidden="true" />
            {t("welcome.characterLabel")}
          </h1>
          <span className="shrink-0 rounded-full bg-surface px-2.5 py-1 text-[10px] text-muted">
            {t("characters.localOnly")}
          </span>
        </div>
        <p className="mt-3 text-sm leading-6 text-muted">
          {t("welcome.characterDescription")}
        </p>
        <Link
          to="/characters"
          className="mt-4 flex items-center gap-2 text-sm text-focus"
        >
          {t("welcome.chooseCharacter")}
          <ArrowUpRight size={15} aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}
