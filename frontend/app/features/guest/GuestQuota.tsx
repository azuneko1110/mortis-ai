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
  // Quiet until it matters.
  const low = replies.remaining <= 3;
  return (
    <p
      className={`mx-auto w-full max-w-3xl px-5 pt-2 sm:px-9 ${low ? "text-sm text-ink" : "text-xs text-muted"}`}
    >
      <span data-testid="guest-quota">{t("guest.remaining", replies)}</span>
      {low && (
        <>
          {" "}
          <Link
            to="/login"
            className="relative font-medium text-focus underline underline-offset-4 before:absolute before:-inset-x-2 before:-inset-y-3 before:content-['']"
          >
            {t("guest.signInForMore")}
          </Link>
        </>
      )}
    </p>
  );
}
