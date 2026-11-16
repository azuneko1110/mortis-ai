import { protectedLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { optionalPortraits } from "~/lib/api/portraits.server";
import { portraitSources } from "~/features/portraits/model";
import { charactersApi } from "~/lib/api/characters.server";
import { ApiError, safeError } from "~/lib/api/client.server";
import { isId } from "~/lib/api/models";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { Route } from "./+types/characters-detail";
import {
  CharacterPage,
  CharacterNotFound,
} from "~/features/characters/components/CharacterPage";
import { CharacterAvatar } from "~/features/characters/components/CharacterAvatar";
import { StartCharacterChat } from "~/features/characters/components/StartCharacterChat";
import { DeleteCharacterDialog } from "~/features/characters/components/DeleteCharacterDialog";

export async function loader({ params, request }: Route.LoaderArgs) {
  return protectedLoader(request, async (client) => {
    try {
      if (!isId(params.characterId)) throw new ApiError("notFound", 404);
      return {
        character: await charactersApi.get(
          params.characterId,
          request.signal,
          client,
        ),
        portraits: await optionalPortraits(
          params.characterId,
          request.signal,
          client,
        ),
        error: null,
      };
    } catch (error) {
      return { character: null, portraits: null, error: safeError(error) };
    }
  });
}

export default function CharacterDetails({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const { character, portraits, error } = loaderData;
  if (error?.kind === "notFound") return <CharacterNotFound />;
  if (!character)
    return (
      <CharacterPage title={t("characters.navigation")}>
        <ApiFeedback error={error} retry />
      </CharacterPage>
    );
  return (
    <CharacterPage title={character.name}>
      <Link
        to="/characters"
        className="text-sm text-focus underline underline-offset-4"
      >
        {t("characters.backToLibrary")}
      </Link>
      <div className="mt-6 max-w-3xl rounded-panel border border-line bg-surface-raised p-5 sm:p-6">
        <CharacterAvatar
          avatar={character.avatar}
          large
          portrait={{
            sources: portraitSources(portraits, true),
            alt: t("portraits.avatarAlt", { name: character.name }),
          }}
        />
        <p className="mt-4 text-sm leading-6 text-muted">
          {t("characters.demoNotice")}
        </p>
        <dl className="mt-6 space-y-6">
          {(["description", "personality", "systemPrompt"] as const).map(
            (field) => (
              <div key={field}>
                <dt className="text-sm font-medium">
                  {t(`characters.${field}`)}
                </dt>
                <dd className="mt-2 whitespace-pre-wrap text-sm leading-6 text-muted [overflow-wrap:anywhere]">
                  {character[field] || t("characters.notSet")}
                </dd>
              </div>
            ),
          )}
        </dl>
        <div className="mt-8 flex flex-wrap gap-3">
          <StartCharacterChat character={character} />
          <Link
            to={`/characters/${encodeURIComponent(character.id)}/edit`}
            className="secondary-button"
          >
            {t("characters.edit")}
          </Link>
          <Link
            to={`/characters/${character.id}/memories`}
            className="secondary-button"
          >
            {t("memories.title")}
          </Link>
          <Link
            to={`/characters/${character.id}/state`}
            className="secondary-button"
          >
            {t("characterState.title")}
          </Link>
          <Link
            to={`/characters/${character.id}/lore`}
            className="secondary-button"
          >
            {t("lore.title")}
          </Link>
          <DeleteCharacterDialog character={character} />
        </div>
      </div>
    </CharacterPage>
  );
}
