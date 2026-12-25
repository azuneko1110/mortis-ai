import type { Route } from "./+types/public-characters";
import { PublicCharacterList } from "~/features/public-characters/PublicCharacterList";
import { publicCharactersApi } from "~/lib/api/public-characters.server";
import { visitorLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";

export function loader({ request }: Route.LoaderArgs) {
  return visitorLoader(request, async (client, account) => ({
    access: account?.role ?? ("VISITOR" as const),
    page: await publicCharactersApi.page(client, null, request.signal),
  }));
}

export default function PublicCharacters({ loaderData }: Route.ComponentProps) {
  return (
    <PublicCharacterList
      access={loaderData.access}
      firstPage={loaderData.page}
    />
  );
}
