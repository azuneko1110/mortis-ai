import { protectedLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { Outlet, useNavigation, useRevalidator } from "react-router";
import { useEffect } from "react";
import { CsrfProvider } from "~/lib/auth/CsrfForm";
import { authExpired } from "~/lib/auth/response.client";
import { ProtectedSession } from "~/lib/auth/ProtectedSession";
import { LogoutProvider } from "~/lib/auth/LogoutProvider";
import { useTranslation } from "react-i18next";
import type { Route } from "./+types/app-layout";
import { AppLayout } from "~/components/layout/AppLayout";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { CharacterProvider } from "~/features/characters/CharacterProvider";
import { ChatWindowProvider } from "~/features/chat/ChatWindowProvider";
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
  return (
    <ProtectedSession key={loaderData.user.id}>
      <AuthenticatedApplication loaderData={loaderData} />
    </ProtectedSession>
  );
}
function AuthenticatedApplication({
  loaderData,
}: {
  loaderData: Route.ComponentProps["loaderData"];
}) {
  const navigation = useNavigation();
  const revalidator = useRevalidator();
  useEffect(() => {
    let checking = false;
    const controller = new AbortController();
    // Native image requests cannot expose response headers to JavaScript.
    const imageError = async (event: Event) => {
      if (
        !(event.target instanceof HTMLImageElement) ||
        !event.target.src.startsWith(
          window.location.origin + "/resources/portraits/",
        ) ||
        checking
      )
        return;
      checking = true;
      try {
        const response = await fetch("/auth/me", {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.status === 401) authExpired();
      } catch {
        /* Existing image fallback remains available during network failure. */
      } finally {
        checking = false;
      }
    };
    window.addEventListener("error", imageError, true);
    return () => {
      controller.abort();
      window.removeEventListener("error", imageError, true);
    };
  }, []);
  useEffect(() => {
    const check = () => {
      if (
        document.visibilityState === "visible" &&
        revalidator.state === "idle"
      )
        void revalidator.revalidate();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) check();
    };
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [revalidator]);
  const { t } = useTranslation();
  return (
    <CsrfProvider>
      <LogoutProvider>
        <ConversationProvider
          ownerId={loaderData.user.id}
          conversations={loaderData.conversations}
          ready={!loaderData.error}
          error={loaderData.error}
        >
          <CharacterProvider
            characters={loaderData.characters}
            ready={!loaderData.error}
          >
            <ChatWindowProvider>
              <AppLayout user={loaderData.user}>
                <ApiFeedback error={loaderData.error} retry />
                {navigation.state === "loading" && (
                  <p role="status" className="px-4 py-2 text-sm text-muted">
                    {t("api.loading")}
                  </p>
                )}
                <Outlet />
              </AppLayout>
            </ChatWindowProvider>
          </CharacterProvider>
        </ConversationProvider>
      </LogoutProvider>
    </CsrfProvider>
  );
}
