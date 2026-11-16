import { protectedLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { Outlet, useNavigation, useRevalidator } from "react-router";
import { useEffect } from "react";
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
  return protectedLoader(request, async (client, account) => {
    try {
      const [characters, conversations] = await Promise.all([
        charactersApi.list(request.signal, client),
        conversationsApi.list(request.signal, client),
      ]);
      return {
        user: account,
        characters,
        conversations,
        error: null as UiError | null,
      };
    } catch (error) {
      return {
        user: account,
        characters: [],
        conversations: [],
        error: safeError(error),
      };
    }
  });
}
export default function ApplicationLayout({
  loaderData,
}: Route.ComponentProps) {
  const navigation = useNavigation();
  const revalidator = useRevalidator();
  useEffect(() => {
    const check = () => {
      if (
        document.visibilityState === "visible" &&
        revalidator.state === "idle"
      )
        void revalidator.revalidate();
    };
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    return () => {
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  }, [revalidator]);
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
        <AppLayout user={loaderData.user}>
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
