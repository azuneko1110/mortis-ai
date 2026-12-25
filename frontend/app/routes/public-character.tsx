import type { Route } from "./+types/public-character";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { CharacterPage } from "~/features/characters/components/CharacterPage";
import { PublicCharacterView } from "~/features/public-characters/PublicCharacterView";
import { ApiError, safeError } from "~/lib/api/client.server";
import { isId } from "~/lib/api/models";
import { publicCharactersApi } from "~/lib/api/public-characters.server";
import { visitorLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";

export function loader({ params, request }: Route.LoaderArgs) {
  return visitorLoader(request, async (client, account) => {
    const canTakeDown = account?.role === "ADMIN";
    const member = account !== null && account.role !== "GUEST";
    try {
      if (!isId(params.characterId)) throw new ApiError("notFound", 404);
      const shared = await publicCharactersApi.get(
        client,
        params.characterId,
        request.signal,
      );
      return { shared, member, canTakeDown, error: null };
    } catch (error) {
      return { shared: null, member, canTakeDown, error: safeError(error) };
    }
  });
}

export default function PublicCharacterPage({
  loaderData,
}: Route.ComponentProps) {
  const { t } = useTranslation();
  const { shared, member, canTakeDown, error } = loaderData;
  if (shared)
    return (
      <PublicCharacterView
        key={shared.character.id}
        shared={shared}
        member={member}
        canTakeDown={canTakeDown}
      />
    );
  const missing = error?.kind === "notFound";
  return (
    <CharacterPage
      title={t(
        missing ? "publicCharacters.unavailable" : "publicCharacters.title",
      )}
    >
      {missing ? (
        <p className="text-sm text-muted">
          {t("publicCharacters.unavailableDescription")}
        </p>
      ) : (
        <ApiFeedback error={error} retry />
      )}
      <Link
        to="/characters?tab=discover"
        className="mt-6 inline-block text-focus underline underline-offset-4"
      >
        {t("publicCharacters.back")}
      </Link>
    </CharacterPage>
  );
}
