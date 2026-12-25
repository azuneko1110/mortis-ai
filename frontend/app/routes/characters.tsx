import type { Route } from "./+types/characters";
import { PublicCharacterList } from "~/features/public-characters/PublicCharacterList";
import { publicCharactersApi } from "~/lib/api/public-characters.server";
import { cards } from "~/lib/api/navigation";
import { useAccount } from "~/lib/auth/account";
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

/** Loads the published characters for Discover, or null for the user's own library. */
export function loader({ request }: Route.LoaderArgs) {
  return visitorLoader(request, async (client, account) => {
    const published = () =>
      publicCharactersApi.page(client, null, request.signal);
    if (!account) return published();
    const tab = new URL(request.url).searchParams.get("tab");
    if (tab === "discover") return published();
    if (tab === "mine") return null;
    // An empty library opens on Discover, unless that is empty or fails too.
    try {
      const own = await client.request("/api/v1/navigation/characters", cards, {
        signal: request.signal,
      });
      if (own.items.length) return null;
      const page = await published();
      return page.items.length ? page : null;
    } catch {
      return null;
    }
  });
}

export default function Characters({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  if (!useAccount() && loaderData)
    return (
      <CharacterPage title={t("publicCharacters.title")}>
        <PublicCharacterList firstPage={loaderData} />
      </CharacterPage>
    );
  return (
    <CharacterPage title={t("characters.library")}>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <nav aria-label={t("characters.lists")} className="flex gap-2">
          {(
            [
              ["mine", "characters.mine", !loaderData],
              ["discover", "publicCharacters.navigation", !!loaderData],
            ] as const
          ).map(([tab, label, current]) => (
            <Link
              key={tab}
              to={`/characters?tab=${tab}`}
              aria-current={current ? "page" : undefined}
              className="inline-flex min-h-11 items-center border-b-2 border-transparent px-3 text-sm font-medium text-muted hover:text-ink aria-[current=page]:border-focus aria-[current=page]:text-ink"
            >
              {t(label)}
            </Link>
          ))}
        </nav>
        <Link
          to="/characters/new"
          className="primary-button brand-button brand-button-page"
        >
          {t("characters.create")}
        </Link>
      </div>
      {loaderData ? (
        <PublicCharacterList firstPage={loaderData} />
      ) : (
        <CharacterLibrary />
      )}
    </CharacterPage>
  );
}

function CharacterLibrary() {
  const { t } = useTranslation();
  const manager = useCharacters();
  return (
    <>
      <p className="mb-6 max-w-xl text-sm leading-6 text-muted">
        {t("characters.libraryDescription")}
      </p>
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
    </>
  );
}
