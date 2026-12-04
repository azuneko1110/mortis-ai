import { useState } from "react";
import { Heart } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useProtectedSession } from "~/lib/auth/ProtectedSession";
import { initializeCsrf } from "~/lib/auth/login.client";
import { resourceFetch } from "~/lib/auth/response.client";
import {
  offerResponses,
  stateView,
  type OfferResponse,
} from "~/features/character-state/model";
import { notifyConfirmedState } from "~/features/character-state/progressionRefresh";

/**
 * A confession the character made in a completed reply, answered here. The confirmed state the
 * server returns replaces the chat's state, which hides the card.
 */
export function ConfessionOffer({
  characterId,
  characterName,
  offerId,
  disabled,
}: {
  characterId: string;
  characterName: string;
  offerId: string;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const scope = useProtectedSession()?.signal;
  const [sending, setSending] = useState<OfferResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const path = `/resources/character-state/${encodeURIComponent(characterId)}`;

  async function read() {
    const response = await resourceFetch(path);
    const value = await response.json();
    if (!response.ok || value.error) throw new Error("State unavailable");
    return stateView(value.state);
  }

  async function answer(response: OfferResponse) {
    if (sending) return;
    setSending(response);
    setFailed(false);
    try {
      const token = await initializeCsrf();
      const result = await resourceFetch(path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-TOKEN": token,
        },
        body: JSON.stringify({ offerId, response }),
      });
      const value = await result.json();
      if (!result.ok || value.error) throw new Error("Answer failed");
      notifyConfirmedState({ state: stateView(value.state), scope });
    } catch {
      setFailed(true);
      // The offer may have lapsed elsewhere; show the current state either way.
      try {
        notifyConfirmedState({ state: await read(), scope });
      } catch {
        // Keep the card so the answer can be retried.
      }
    } finally {
      setSending(null);
    }
  }

  return (
    <section
      aria-label={t("chat.offer.label")}
      className="mx-auto mb-2 flex w-full max-w-3xl flex-col gap-2 rounded-lg border border-line px-4 py-3"
    >
      <p className="flex items-center gap-2 text-sm">
        <Heart aria-hidden="true" className="h-4 w-4 text-focus" />
        {t("chat.offer.description", { name: characterName })}
      </p>
      <div className="flex flex-wrap gap-2">
        {offerResponses.map((response) => (
          <button
            key={response}
            type="button"
            className={
              response === "ACCEPT" ? "primary-button" : "secondary-button"
            }
            disabled={disabled || sending !== null}
            onClick={() => void answer(response)}
          >
            {t(`chat.offer.${response}`)}
          </button>
        ))}
      </div>
      {failed && (
        <p role="alert" className="text-sm text-muted">
          {t("chat.offer.failed")}
        </p>
      )}
    </section>
  );
}
