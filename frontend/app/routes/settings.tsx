export { pageLoader as loader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { LanguageSwitcher } from "~/components/common/LanguageSwitcher";
import { ChangePassword } from "~/features/account/ChangePassword";
import { AccountSection } from "~/components/layout/AccountSection";
import { useAccount } from "~/lib/auth/account";
import { ThemeSwitcher } from "~/components/common/ThemeSwitcher";
import { BubbleSwitcher } from "~/components/common/BubbleSwitcher";
import { ChatStyleSwitcher } from "~/components/common/ChatStyleSwitcher";
export default function Settings() {
  const { t } = useTranslation();
  const account = useAccount();
  const guest = account?.role === "GUEST";
  const heading = useRef<HTMLHeadingElement>(null);
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    // SSR controls can receive focus before hydration runs this effect.
    if (!section.current?.contains(document.activeElement))
      heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section
      ref={section}
      aria-labelledby="settings-title"
      className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-9 md:pb-9 md:pt-2"
    >
      <div className="mx-auto w-full max-w-[50rem]">
        <h1
          ref={heading}
          tabIndex={-1}
          id="settings-title"
          className="page-title mb-6 outline-none"
        >
          {t("sidebar.settings")}
        </h1>
        {account && (
          <div className="tile mb-6 p-3 md:hidden">
            <AccountSection user={account} />
          </div>
        )}
        <h2 className="border-b border-line pb-3 text-lg font-bold">
          {t("settings.general")}
        </h2>
        <LanguageSwitcher />
        <ThemeSwitcher />
        <h2 className="mt-4 border-b border-line pb-3 text-lg font-bold">
          {t("settings.chat")}
        </h2>
        <ChatStyleSwitcher />
        <BubbleSwitcher speaker="character" />
        <BubbleSwitcher speaker="user" />
        {!guest && (
          <>
            <h2 className="mt-4 border-b border-line pb-3 text-lg font-bold">
              {t("settings.account")}
            </h2>
            <ChangePassword />
          </>
        )}
      </div>
    </section>
  );
}
