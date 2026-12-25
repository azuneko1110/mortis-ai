import { UserRoundPlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { mutate } from "~/lib/api/mutation.client";
import { useGuestEntry } from "./useGuestEntry";

function EntryFeedback({
  entry,
}: {
  entry: Pick<ReturnType<typeof useGuestEntry>, "entryError" | "error">;
}) {
  const { t } = useTranslation();
  if (!entry.entryError) return <ApiFeedback error={entry.error} />;
  return (
    <p role="alert" className="mt-3 text-sm text-ink">
      {t(
        entry.entryError === "rate_limited"
          ? "guest.tooManyGuests"
          : entry.entryError === "forbidden"
            ? "guest.unavailable"
            : "guest.failed",
      )}
    </p>
  );
}

/** Starts, or returns to, the visitor's own chat with a public character. */
export function StartPublicChat({ id, name }: { id: string; name: string }) {
  const { t } = useTranslation();
  const entry = useGuestEntry();
  return (
    <>
      <button
        type="button"
        className="primary-button brand-button brand-button-page mt-5 w-full"
        disabled={entry.busy}
        aria-busy={entry.busy}
        onClick={() =>
          void entry.enter(async (csrf, signal) => {
            const result = await mutate<{ conversationId: string }>(
              {
                operation: "publicCharacter.chat",
                id,
                title: t("characters.conversationTitle", { name }),
              },
              signal,
              csrf,
            );
            return result.ok
              ? { to: `/?conversation=${result.value.conversationId}` }
              : { error: result.error };
          })
        }
      >
        {t(entry.busy ? "guest.starting" : "characters.startChat")}
      </button>
      <p className="mt-3 text-sm leading-6 text-muted">{t("guest.chatHelp")}</p>
      <EntryFeedback entry={entry} />
    </>
  );
}

export function CreateAsGuest() {
  const { t } = useTranslation();
  const entry = useGuestEntry();
  return (
    <div className="mb-6">
      <button
        type="button"
        className="secondary-button gap-2"
        disabled={entry.busy}
        aria-busy={entry.busy}
        onClick={() =>
          void entry.enter(() => Promise.resolve({ to: "/characters/new" }))
        }
      >
        <UserRoundPlus size={16} aria-hidden="true" />
        {t("sidebar.createCharacter")}
      </button>
      <EntryFeedback entry={entry} />
    </div>
  );
}
