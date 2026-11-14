import { Outlet, useNavigation } from "react-router";
import { useTranslation } from "react-i18next";
import type { Route } from "./+types/app-layout";
import { AppLayout } from "~/components/layout/AppLayout";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { CharacterProvider } from "~/features/characters/CharacterProvider";
import { ConversationProvider } from "~/features/conversations/ConversationProvider";
import { charactersApi } from "~/lib/api/characters.server";
import { conversationsApi } from "~/lib/api/conversations.server";
import { safeError } from "~/lib/api/client.server";
import type { UiError } from "~/lib/api/types";

export async function loader({ request }: Route.LoaderArgs) {
  try {
    const [characters, conversations] = await Promise.all([
      charactersApi.list(request.signal),
      conversationsApi.list(request.signal),
    ]);
    return { characters, conversations, error: null as UiError | null };
  } catch (error) {
    return { characters: [], conversations: [], error: safeError(error) };
  }
}
export default function ApplicationLayout({
  loaderData,
}: Route.ComponentProps) {
  const navigation = useNavigation();
  const { t } = useTranslation();
  return (
    <ConversationProvider
      conversations={loaderData.conversations}
      ready={!loaderData.error}
    >
      <CharacterProvider
        characters={loaderData.characters}
        ready={!loaderData.error}
      >
        <AppLayout>
          <ApiFeedback error={loaderData.error} retry />
          {navigation.state === "loading" && (
            <p role="status" className="px-4 py-2 text-sm text-muted">
              {t("api.loading")}
            </p>
          )}
          <Outlet />
        </AppLayout>
      </CharacterProvider>
    </ConversationProvider>
  );
}
