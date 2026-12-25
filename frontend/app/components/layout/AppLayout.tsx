import type { AuthUser } from "~/lib/auth/resources.server";
import { useState, type CSSProperties, type ReactNode } from "react";
import { useRouteLoaderData } from "react-router";
import type { loader as chatLoader } from "~/routes/home";
import { useCharacterMood } from "~/features/character-state/useCharacterMood";
import { useChatStyle } from "~/features/chat/style/ChatStyleProvider";
import { useTranslation } from "react-i18next";
import { AppHeader } from "./AppHeader";
import { AppSidebar } from "./AppSidebar";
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

  return (
    <div className="flex h-dvh min-h-0 overflow-hidden bg-canvas">
      <a
        href="#main-content"
        className="sr-only fixed left-4 top-4 z-50 rounded-control bg-active px-4 py-2 text-ink focus:not-sr-only"
      >
        {t("app.skipToContent")}
      </a>
      <aside
        id="desktop-sidebar"
        className={`${sidebarOpen ? "hidden md:flex" : "hidden"} w-64 shrink-0 flex-col border-r border-line bg-sidebar lg:w-72`}
      >
        <div className="flex h-16 shrink-0 items-center gap-3 px-6">
          <span className="flex size-9 items-center justify-center text-ink">
            <img
              src="/mortis.png"
              alt=""
              width={32}
              height={32}
              className="size-8 object-contain"
            />
          </span>
          <span className="text-lg font-semibold tracking-tight">
            {t("app.name")}
          </span>
        </div>
        <AppSidebar user={user} />
      </aside>
      <div
        className="mood-scope flex min-h-0 min-w-0 flex-1 flex-col bg-canvas"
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
