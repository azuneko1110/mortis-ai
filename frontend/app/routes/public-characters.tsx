import type { Route } from "./+types/public-characters";
import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { CharacterAvatar } from "~/features/characters/components/CharacterAvatar";
import { CharacterPage } from "~/features/characters/components/CharacterPage";
import { CreateAsGuest } from "~/features/guest/GuestEntry";
import {
  publicCards,
  publicPortraitUrl,
} from "~/features/public-characters/model";
import { publicCharactersApi } from "~/lib/api/public-characters.server";
import { useNavigationPage } from "~/lib/api/useNavigationPage";
import { visitorLoader } from "~/lib/auth/guard.server";
export { authHeaders as headers } from "~/lib/auth/headers";

export function loader({ request }: Route.LoaderArgs) {
  return visitorLoader(request, async (client, account) => ({
    access: account?.role ?? "VISITOR",
    page: await publicCharactersApi.page(client, null, request.signal),
  }));
}

export default function PublicCharacters({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation();
  const page = useNavigationPage(
    "public-characters",
    loaderData.page,
    publicCards,
  );
  const { access } = loaderData;
  const member = access !== "VISITOR" && access !== "GUEST";
  return (
    <CharacterPage title={t("publicCharacters.title")}>
      <p className="mb-6 max-w-xl text-sm leading-6 text-muted">
        {t(member ? "publicCharacters.intro" : "guest.discoverIntro")}
      </p>
      {access === "VISITOR" && <CreateAsGuest />}
      {page.items.length === 0 ? (
        <div className="rounded-panel border border-line bg-surface-raised p-8 text-center">
          <h2 className="font-medium">{t("publicCharacters.empty")}</h2>
          {member && (
            <p className="mt-2 text-sm text-muted">
              {t("publicCharacters.emptyDescription")}
            </p>
          )}
        </div>
      ) : (
        <ul className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {page.items.map((card) => (
            <li
              key={card.id}
              className="flex min-w-0 flex-col rounded-panel border border-line bg-surface-raised p-4"
            >
              <div className="flex min-w-0 items-center gap-3">
                <CharacterAvatar
                  avatar={card.avatar}
                  size="card"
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
                <div className="min-w-0">
                  <h2 className="text-base font-semibold leading-6">
                    <Link
                      className="inline-flex max-w-full items-start gap-1 rounded-sm text-ink underline-offset-4 hover:underline"
                      title={card.name}
                      to={`/discover/${encodeURIComponent(card.id)}`}
                    >
                      <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">
                        {card.name}
                      </span>
                      <ArrowUpRight
                        size={14}
                        className="mt-1 shrink-0"
                        aria-hidden="true"
                      />
                    </Link>
                  </h2>
                  <p className="mt-1 text-xs text-muted [overflow-wrap:anywhere]">
                    {card.mine
                      ? t("publicCharacters.mine")
                      : t("publicCharacters.by", { author: card.author })}
                  </p>
                </div>
              </div>
              {card.description && (
                <p className="mt-3 line-clamp-3 whitespace-pre-wrap break-words text-sm leading-6 text-muted">
                  {card.description}
                </p>
              )}
            </li>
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
    </CharacterPage>
  );
}
