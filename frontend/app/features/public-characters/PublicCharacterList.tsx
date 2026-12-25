import { useTranslation } from "react-i18next";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { CharacterCard } from "~/features/characters/components/CharacterCard";
import { CreateAsGuest } from "~/features/guest/GuestEntry";
import { useNavigationPage } from "~/lib/api/useNavigationPage";
import { useAccount } from "~/lib/auth/account";
import type { NavigationPage } from "~/lib/api/navigation";
import { publicCards, publicPortraitUrl, type PublicCard } from "./model";

/** The published characters: the Discover tab, and the start page of visitors. */
export function PublicCharacterList({
  firstPage,
}: {
  firstPage: NavigationPage<PublicCard>;
}) {
  const { t } = useTranslation();
  const account = useAccount();
  const page = useNavigationPage("public-characters", firstPage, publicCards);
  const member = account !== null && account.role !== "GUEST";
  return (
    <>
      <p className="mb-6 max-w-xl text-sm leading-6 text-muted">
        {t(member ? "publicCharacters.intro" : "guest.discoverIntro")}
      </p>
      {!account && <CreateAsGuest />}
      {page.items.length === 0 ? (
        <div className="tile p-8 text-center">
          <h2 className="font-bold">{t("publicCharacters.empty")}</h2>
          {member && (
            <p className="mt-2 text-sm text-muted">
              {t("publicCharacters.emptyDescription")}
            </p>
          )}
        </div>
      ) : (
        <ul className="character-grid">
          {page.items.map((card) => (
            <CharacterCard
              key={card.id}
              character={card}
              to={`/discover/${encodeURIComponent(card.id)}`}
              note={
                card.mine
                  ? t("publicCharacters.mine")
                  : t("publicCharacters.by", { author: card.author })
              }
              portrait={{
                sources: card.portraitId
                  ? [
                      publicPortraitUrl(
                        card.id,
                        { id: card.portraitId, expression: "DEFAULT" },
                        true,
                      ),
                    ]
                  : [],
                alt: t("portraits.avatarAlt", { name: card.name }),
              }}
            />
          ))}
        </ul>
      )}
      <ApiFeedback error={page.error} />
      {page.more && (
        <button
          type="button"
          className="secondary-button mt-4"
          disabled={page.loading}
          onClick={page.more}
        >
          {t(page.loading ? "api.loading" : "characters.loadMore")}
        </button>
      )}
    </>
  );
}
