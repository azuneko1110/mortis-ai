import { protectedLoader, visitorLoader } from "~/lib/auth/guard.server";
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
import { VisitorLayout } from "~/components/layout/VisitorLayout";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { CharacterProvider } from "~/features/characters/CharacterProvider";
import { ChatWindowProvider } from "~/features/chat/ChatWindowProvider";
import { ConversationProvider } from "~/features/conversations/ConversationProvider";
import { cards, chats } from "~/lib/api/navigation";
import { isId } from "~/lib/api/models";
import type { ShouldRevalidateFunction } from "react-router";
import { safeError, type ApiClient } from "~/lib/api/client.server";
import { guestAccess, type AuthUser } from "~/lib/auth/resources.server";
import type { UiError } from "~/lib/api/types";

// Deep links to a character outside the first page need that specific card.
export const shouldRevalidate: ShouldRevalidateFunction = ({
  currentUrl,
  nextUrl,
  defaultShouldRevalidate,
}) =>
  // Opening a gallery image or switching a characters tab changes nothing in the sidebar.
  (defaultShouldRevalidate &&
    !(
      ["/gallery", "/characters"].includes(currentUrl.pathname) &&
      nextUrl.pathname === currentUrl.pathname &&
      currentUrl.search !== nextUrl.search
    )) ||
  (currentUrl.pathname !== nextUrl.pathname &&
    nextUrl.pathname.startsWith("/characters/"));

export async function loader({ request }: Route.LoaderArgs) {
  const load = (client: ApiClient, account: AuthUser) =>
    loadWorkspace(request, client, account);
  // Pages open to everyone; all but the gallery only while the backend allows guests.
  // The home page is listed for its redirect: a chat link still requires an account.
  return /^\/(gallery|characters|discover\/[^/]+)?\/?$/.test(
    new URL(request.url).pathname,
  )
    ? visitorLoader(request, async (client, account) =>
        account
          ? load(client, account)
          : { account: null, guestAccess: await guestAccess(client) },
      )
    : protectedLoader(request, load);
}

type Workspace = Awaited<ReturnType<typeof loadWorkspace>>;

async function loadWorkspace(
  request: Request,
  client: ApiClient,
  account: AuthUser,
) {
  try {
    const url = new URL(request.url);
    const conversationId = url.searchParams.get("conversation");
    const characterId = url.pathname.split("/")[2];
    const chatQuery = isId(conversationId)
      ? "?conversationId=" + conversationId
      : "";
    const cardQuery =
      url.pathname.startsWith("/characters/") && isId(characterId)
        ? "?characterId=" + characterId
        : chatQuery;
    const [characters, conversations] = await Promise.all([
      client.request("/api/v1/navigation/characters" + cardQuery, cards, {
        signal: request.signal,
      }),
      client.request("/api/v1/navigation/conversations" + chatQuery, chats, {
        signal: request.signal,
      }),
    ]);
    return {
      account,
      characters,
      conversations,
      error: null as UiError | null,
    };
  } catch (error) {
    return {
      account,
      characters: { items: [], focused: null, nextCursor: null },
      conversations: {
        items: [],
        focused: null,
        nextCursor: null,
        imagesEnabled: false,
      },
      error: safeError(error),
    };
  }
}
export default function ApplicationLayout({
  loaderData,
}: Route.ComponentProps) {
  if (!loaderData.account)
    return (
      <VisitorLayout guestAccess={loaderData.guestAccess}>
        <Outlet />
      </VisitorLayout>
    );
  return (
    <ProtectedSession key={loaderData.account.id}>
      <AuthenticatedApplication loaderData={loaderData} />
    </ProtectedSession>
  );
}
function AuthenticatedApplication({ loaderData }: { loaderData: Workspace }) {
  const navigation = useNavigation();
  const revalidator = useRevalidator();
  useEffect(() => {
    let checking = false;
    const controller = new AbortController();
    // Native image requests cannot expose response headers to JavaScript.
    const imageError = async (event: Event) => {
      if (
        !(event.target instanceof HTMLImageElement) ||
        !["portraits", "public-portraits", "gallery"].some((kind) =>
          (event.target as HTMLImageElement).src.startsWith(
            `${window.location.origin}/resources/${kind}/`,
          ),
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
          ownerId={loaderData.account.id}
          conversations={loaderData.conversations}
          ready={!loaderData.error}
          error={loaderData.error}
        >
          <CharacterProvider
            characters={loaderData.characters}
            ready={!loaderData.error}
          >
            <ChatWindowProvider>
              <AppLayout user={loaderData.account}>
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
