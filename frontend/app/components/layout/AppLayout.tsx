import { CharacterEventDiscovery } from "~/features/character-events/CharacterEventDiscovery";
import type { AuthUser } from "~/lib/auth/resources.server";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useRouteLoaderData } from "react-router";
import type { loader as chatLoader } from "~/routes/home";
import { useCharacterMood } from "~/features/character-state/useCharacterMood";
import { useChatStyle } from "~/features/chat/style/ChatStyleProvider";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AppHeader } from "./AppHeader";
import { AppSidebar } from "./AppSidebar";

export function AppLayout({
  children,
  user,
}: {
  children: ReactNode;
  user: AuthUser;
}) {
  const { t } = useTranslation();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const chat = useRouteLoaderData<typeof chatLoader>("routes/home");
  const characterState = useCharacterMood(chat?.characterId, chat?.state);
  const chatStyle = useChatStyle().style;

  useEffect(() => {
    const breakpoint = window.matchMedia("(min-width: 768px)");
    const closeOnDesktop = () => {
      if (breakpoint.matches) drawer.current?.close();
    };
    breakpoint.addEventListener("change", closeOnDesktop);
    return () => breakpoint.removeEventListener("change", closeOnDesktop);
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [mobileOpen]);

  return (
    <CharacterEventDiscovery accountId={user.id}>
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
            accountId={user.id}
            sidebarOpen={sidebarOpen}
            mobileOpen={mobileOpen}
            onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
            onOpenMobile={() => {
              drawer.current?.showModal();
              setMobileOpen(true);
            }}
          />
          <main
            id="main-content"
            tabIndex={-1}
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden outline-none"
          >
            {children}
          </main>
        </div>
        <dialog
          ref={drawer}
          id="mobile-sidebar"
          aria-label={t("sidebar.navigation")}
          onClose={() => setMobileOpen(false)}
          onKeyDown={(event) => {
            if (event.key !== "Tab") return;
            const focusable = Array.from(
              event.currentTarget.querySelectorAll<HTMLElement>(
                'button:not(:disabled), summary, a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
              ),
            ).filter((element) => element.getClientRects().length > 0);
            const first = focusable[0];
            const last = focusable.at(-1);
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first?.focus();
            }
          }}
          onClick={(event) => {
            if (event.target !== event.currentTarget) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            if (
              event.clientX > bounds.right ||
              event.clientX < bounds.left ||
              event.clientY > bounds.bottom ||
              event.clientY < bounds.top
            )
              event.currentTarget.close();
          }}
          className="m-0 h-dvh max-h-none w-72 max-w-[85vw] bg-sidebar p-0 text-ink backdrop:bg-overlay/50 open:flex open:flex-col"
        >
          <div className="flex h-16 shrink-0 items-center justify-between px-6">
            <span className="font-semibold">{t("app.name")}</span>
            <button
              type="button"
              className="icon-button"
              onClick={() => drawer.current?.close()}
              aria-label={t("header.closeSidebar")}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          <AppSidebar user={user} onNavigate={() => drawer.current?.close()} />
        </dialog>
      </div>
    </CharacterEventDiscovery>
  );
}
