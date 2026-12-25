import type { Route } from "./+types/characters";
import { PublicCharacterList } from "~/features/public-characters/PublicCharacterList";
import { publicCharactersApi } from "~/lib/api/public-characters.server";
import { visitorLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { ArrowUpRight } from "lucide-react";
import { defaultPortraitUrl } from "~/features/portraits/model";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { useCharacters } from "~/features/characters/CharacterProvider";
import { CharacterAvatar } from "~/features/characters/components/CharacterAvatar";
import { CharacterPage } from "~/features/characters/components/CharacterPage";
import { StartCharacterChat } from "~/features/characters/components/StartCharacterChat";

/** Visitors have no library yet and start with the published characters. */
export function loader({ request }: Route.LoaderArgs) {
  return visitorLoader(request, async (client, account) =>
    account ? null : publicCharactersApi.page(client, null, request.signal),
  );
}

export default function Characters({ loaderData }: Route.ComponentProps) {
  return loaderData ? (
    <PublicCharacterList access="VISITOR" firstPage={loaderData} />
  ) : (
    <CharacterLibrary />
  );
}

function CharacterLibrary() {
  const { t } = useTranslation();
  const manager = useCharacters();
  return (
    <CharacterPage title={t("characters.library")}>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <p className="max-w-xl text-sm leading-6 text-muted">
          {t("characters.libraryDescription")}
        </p>
        <Link
          to="/characters/new"
          className="primary-button brand-button brand-button-page"
        >
          {t("characters.create")}
        </Link>
      </div>
      {!manager.isReady ? null : manager.characters.length === 0 ? (
        <div className="rounded-panel border border-line bg-surface-raised p-8 text-center">
          <h2 className="font-medium">{t("characters.empty")}</h2>
          <p className="mt-2 text-sm text-muted">
            {t("characters.emptyDescription")}
          </p>
        </div>
      ) : (
        <ul className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {manager.characters.map((character) => (
            <li
              key={character.id}
              className="flex min-w-0 flex-col rounded-panel border border-line bg-surface-raised p-4"
            >
              <div className="flex min-w-0 items-center gap-3">
                <CharacterAvatar
                  avatar={character.avatar}
                  size="card"
                  portrait={{
                    sources: [defaultPortraitUrl(character.id)],
                    alt: t("portraits.avatarAlt", { name: character.name }),
                  }}
                />
                <h2 className="min-w-0 text-base font-semibold leading-6">
                  <Link
                    className="inline-flex max-w-full cursor-pointer items-start gap-1 rounded-sm text-ink underline-offset-4 hover:underline"
                    title={character.name}
                    to={`/characters/${encodeURIComponent(character.id)}`}
                  >
                    <span className="min-w-0 line-clamp-2 [overflow-wrap:anywhere]">
                      {character.name}
                    </span>
                    <ArrowUpRight
                      size={14}
                      className="mt-1 shrink-0"
                      aria-hidden="true"
                    />
                  </Link>
                </h2>
              </div>
              {character.description && (
                <p className="mt-3 line-clamp-3 whitespace-pre-wrap break-words text-sm leading-6 text-muted">
                  {character.description}
                </p>
              )}
              <div className="mt-4">
                <StartCharacterChat
                  character={character}
                  className="brand-button-compact"
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      <ApiFeedback error={manager.page.error} />
      {manager.page.more && (
        <button
          type="button"
          className="secondary-button mt-4"
          disabled={manager.page.loading}
          onClick={manager.page.more}
        >
          {t(manager.page.loading ? "api.loading" : "characters.loadMore")}
        </button>
      )}
    </CharacterPage>
  );
}
