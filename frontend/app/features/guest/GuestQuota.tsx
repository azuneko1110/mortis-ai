import { useEffect, useEffectEvent, useRef } from "react";
import { Link, useRevalidator } from "react-router";
import { useTranslation } from "react-i18next";
import { useAccount } from "~/lib/auth/account";

/** What is left of today's replies; nothing for accounts. */
export function GuestQuota({ generating }: { generating: boolean }) {
  const { t } = useTranslation();
  const replies = useAccount()?.guestReplies;
  const revalidator = useRevalidator();
  const refresh = useEffectEvent(() => {
    if (replies) void revalidator.revalidate();
  });
  const previous = useRef(generating);
  useEffect(() => {
    // A finished reply does not reload the page's data by itself.
    if (previous.current && !generating) refresh();
    previous.current = generating;
  }, [generating]);
  if (!replies) return null;
  return (
    <p className="mx-auto w-full max-w-3xl px-5 pt-2 text-xs text-muted sm:px-9">
      <span data-testid="guest-quota">{t("guest.remaining", replies)}</span>{" "}
      <Link to="/login" className="text-focus underline underline-offset-4">
        {t("auth.login")}
      </Link>
    </p>
  );
}
