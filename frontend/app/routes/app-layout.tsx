import { protectedLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { Outlet, useNavigation, useRevalidator } from "react-router";
import { useEffect, useState } from "react";
import { CsrfProvider } from "~/lib/auth/CsrfForm";
import { authExpired, authExpiredEvent } from "~/lib/auth/response.client";
import { safeReturnTo } from "~/lib/auth/return-to";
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
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    let redirecting = false;
    let checking = false;
    const controller = new AbortController();
    const expire = () => {
      if (redirecting) return;
      redirecting = true;
      setExpired(true);
      const destination = safeReturnTo(
        window.location.pathname + window.location.search,
      );
      window.location.replace(
        `/login?returnTo=${encodeURIComponent(destination)}`,
      );
    };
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
    window.addEventListener(authExpiredEvent, expire);
    window.addEventListener("error", imageError, true);
    return () => {
      controller.abort();
      window.removeEventListener(authExpiredEvent, expire);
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
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    return () => {
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  }, [revalidator]);
  const { t } = useTranslation();
  if (expired) return null;
  return (
    <CsrfProvider key={loaderData.user.id}>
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
    </CsrfProvider>
  );
}
