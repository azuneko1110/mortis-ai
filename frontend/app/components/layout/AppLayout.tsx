import type { AuthUser } from "~/lib/auth/resources.server";
import { useState, type CSSProperties, type ReactNode } from "react";
import { useLocation, useRouteLoaderData } from "react-router";
import type { loader as chatLoader } from "~/routes/home";
import { useCharacterMood } from "~/features/character-state/useCharacterMood";
import { useChatStyle } from "~/features/chat/style/ChatStyleProvider";
import { useTranslation } from "react-i18next";
import { AppHeader } from "./AppHeader";
import { AppSidebar } from "./AppSidebar";
import { isTopLevel } from "./mobile";
import { MobileNav } from "./MobileNav";

export function AppLayout({
  children,
  user,
}: {
  children: ReactNode;
  user: AuthUser;
}) {
  const { t } = useTranslation();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const chat = useRouteLoaderData<typeof chatLoader>("routes/home");
  const characterState = useCharacterMood(chat?.characterId, chat?.state);
  const chatStyle = useChatStyle().style;
  const { pathname } = useLocation();

  return (
    <div className="flex h-dvh min-h-0 gap-3 overflow-hidden bg-ground md:p-3.5">
      <a
        href="#main-content"
        className="sr-only fixed left-4 top-4 z-50 rounded-control bg-active px-4 py-2 text-ink focus:not-sr-only"
      >
        {t("app.skipToContent")}
      </a>
      <aside
        id="desktop-sidebar"
        className={`${sidebarOpen ? "hidden md:flex" : "hidden"} w-59 shrink-0 flex-col`}
      >
        <div className="flex h-15 shrink-0 items-center gap-3 px-2.5">
          <img
            src="/mortis.png"
            alt=""
            width={40}
            height={40}
            className="size-10 object-contain"
          />
          <span className="wordmark">{t("app.name")}</span>
        </div>
        <AppSidebar user={user} />
      </aside>
      <div
        className={`mood-scope flex min-h-0 min-w-0 flex-1 flex-col bg-canvas md:overflow-hidden md:rounded-shell ${isTopLevel(pathname) ? "main-page max-md:bg-ground" : ""}`}
        data-mood={characterState?.emotion.mood}
        data-chat-style={chat?.characterId ? chatStyle : undefined}
        style={
          characterState
            ? ({
                "--mood-intensity": characterState.emotion.intensity,
              } as CSSProperties)
            : undefined
        }
      >
        <AppHeader
          characterState={characterState}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
        />
        <main
          id="main-content"
          tabIndex={-1}
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden outline-none"
        >
          {children}
        </main>
        <MobileNav />
      </div>
    </div>
  );
}
