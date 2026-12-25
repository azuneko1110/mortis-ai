import type { Route } from "./+types/characters";
import { PublicCharacterList } from "~/features/public-characters/PublicCharacterList";
import { publicCharactersApi } from "~/lib/api/public-characters.server";
import { cards } from "~/lib/api/navigation";
import { useAccount } from "~/lib/auth/account";
import { visitorLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { Plus } from "lucide-react";
import { defaultPortraitUrl } from "~/features/portraits/model";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { useCharacters } from "~/features/characters/CharacterProvider";
import { CharacterCard } from "~/features/characters/components/CharacterCard";
import { CharacterSpotlight } from "~/features/characters/components/CharacterSpotlight";
import { useConversations } from "~/features/conversations/ConversationProvider";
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
      <CharacterPage wide title={t("publicCharacters.title")}>
        <PublicCharacterList firstPage={loaderData} />
      </CharacterPage>
    );
  return (
    <CharacterPage
      wide
      title={t("characters.library")}
      aside={
        <>
          <Link
            to="/characters/new"
            aria-label={t("characters.create")}
            className="primary-button ml-auto flex size-12 items-center justify-center md:hidden"
          >
            <Plus size={22} aria-hidden="true" />
          </Link>
          <nav
            aria-label={t("characters.lists")}
            className="segmented max-md:w-full"
          >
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
                className="segmented-item max-md:flex-1"
              >
                {t(label)}
              </Link>
            ))}
          </nav>
        </>
      }
    >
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
  const { conversations } = useConversations();
  if (!manager.isReady) return <ApiFeedback error={manager.page.error} />;
  // The character of the most recent conversation leads the page.
  const recent = conversations
    .filter(({ characterId }) => characterId)
    .reduce<(typeof conversations)[number] | null>(
      (latest, item) =>
        latest && latest.updatedAt >= item.updatedAt ? latest : item,
      null,
    );
  const spotlight = manager.characters.find(
    ({ id }) => id === recent?.characterId,
  );
  const others = manager.characters.filter((item) => item !== spotlight);
  return (
    <>
      {spotlight && (
        <ul className="mb-7">
          <CharacterSpotlight character={spotlight} />
        </ul>
      )}
      <h2
        className={
          manager.characters.length ? "mb-3.5 text-lg font-bold" : "sr-only"
        }
      >
        {t(spotlight ? "characters.others" : "characters.all")}
      </h2>
      <ul className="character-grid">
        {others.map((character) => (
          <CharacterCard
            key={character.id}
            character={character}
            to={`/characters/${encodeURIComponent(character.id)}`}
            portrait={{
              sources: [defaultPortraitUrl(character.id)],
              alt: t("portraits.avatarAlt", { name: character.name }),
            }}
            actions={<StartCharacterChat compact character={character} />}
          />
        ))}
        {manager.characters.length === 0 && (
          <li className="tile flex min-h-60 flex-col justify-center p-6">
            <h3 className="text-lg font-bold">{t("characters.empty")}</h3>
            <p className="mt-2 text-sm leading-6 text-muted">
              {t("characters.emptyDescription")}
            </p>
          </li>
        )}
        <li className="flex max-md:hidden">
          <Link
            to="/characters/new"
            className="flex min-h-60 w-full flex-col items-center justify-center gap-4 rounded-card border-2 border-dashed border-input-line font-bold text-ink hover:bg-hover motion-safe:transition-colors"
          >
            <span className="flex size-14 items-center justify-center rounded-control bg-tint text-on-tint">
              <Plus size={24} aria-hidden="true" />
            </span>
            {t("characters.create")}
          </Link>
        </li>
      </ul>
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
