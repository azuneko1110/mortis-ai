import { protectedLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { optionalPortraits } from "~/lib/api/portraits.server";
import { defaultPortraitSources } from "~/features/portraits/model";
import { charactersApi } from "~/lib/api/characters.server";
import { ApiError, safeError } from "~/lib/api/client.server";
import { isId } from "~/lib/api/models";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { useTranslation } from "react-i18next";
import type { Route } from "./+types/characters-detail";
import {
  CharacterPage,
  CharacterNotFound,
} from "~/features/characters/components/CharacterPage";
import { CharacterDetailView } from "~/features/characters/components/CharacterDetailView";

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
    <CharacterDetailView
      key={character.id}
      character={character}
      portrait={{
        sources: defaultPortraitSources(portraits),
        alt: t("portraits.avatarAlt", { name: character.name }),
      }}
    />
  );
}
