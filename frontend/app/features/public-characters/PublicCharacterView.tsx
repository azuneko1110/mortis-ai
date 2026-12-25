import { useAccount } from "~/lib/auth/account";
import { useEffect, useId, useRef } from "react";
import { ArrowLeft, EyeOff } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { ConfirmDialog } from "~/components/common/ConfirmDialog";
import { useActionMutation } from "~/lib/api/useActionMutation";
import type { Character } from "../characters/types/character";
import { CharacterAvatar } from "../characters/components/CharacterAvatar";
import { CharacterInformation } from "../characters/components/CharacterInformation";
import { StartPublicChat } from "../guest/GuestEntry";
import { publicPortraitUrl, type PublicCharacter } from "./model";

export function PublicCharacterView({
  shared,
  member,
  canTakeDown,
}: {
  shared: PublicCharacter;
  /** False for visitors and guests, who chat right away instead of collecting copies. */
  member: boolean;
  canTakeDown: boolean;
}) {
  const { t } = useTranslation();
  // Visitors have no header with a back link.
  const account = useAccount();
  const navigate = useNavigate();
  const copy = useActionMutation();
  const takeDown = useActionMutation();
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const { character, author, mine, portraits, lore } = shared;
  const portrait = portraits.find((item) => item.expression === "DEFAULT");
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section
      aria-labelledby={id}
      className="character-detail min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6"
    >
      <div className="mx-auto w-full max-w-[1280px]">
        <Link
          to="/characters?tab=discover"
          className={`mb-5 inline-flex min-h-11 items-center gap-2 rounded-control text-sm text-muted hover:text-ink ${account ? "max-md:hidden" : ""}`}
        >
          <ArrowLeft size={18} aria-hidden="true" />
          {t("publicCharacters.back")}
        </Link>
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)] lg:gap-6 xl:grid-cols-[300px_minmax(0,1fr)]">
          <div className="rounded-card border border-line bg-surface-raised p-4 sm:p-5">
            <div className="flex min-w-0 items-center gap-4 lg:flex-col lg:items-start">
              <CharacterAvatar
                avatar={character.avatar}
                size="card"
                portrait={{
                  sources: portrait
                    ? [publicPortraitUrl(character.id, portrait, true)]
                    : [],
                  alt: t("portraits.avatarAlt", { name: character.name }),
                }}
              />
              <div className="min-w-0">
                <h1
                  id={id}
                  ref={heading}
                  tabIndex={-1}
                  className="text-2xl font-semibold tracking-tight outline-none [overflow-wrap:anywhere]"
                >
                  {character.name}
                </h1>
                <p className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">
                  {mine
                    ? t("publicCharacters.mine")
                    : t("publicCharacters.by", { author })}
                </p>
              </div>
            </div>
            {mine ? (
              <Link
                to={`/characters/${encodeURIComponent(character.id)}`}
                className="secondary-button mt-5 w-full"
              >
                {t("publicCharacters.manage")}
              </Link>
            ) : !member ? (
              <StartPublicChat id={character.id} name={character.name} />
            ) : (
              <>
                <button
                  type="button"
                  className="primary-button brand-button brand-button-page mt-5 w-full"
                  disabled={copy.busy}
                  onClick={async () => {
                    const result = await copy.submit<Character>({
                      operation: "publicCharacter.copy",
                      id: character.id,
                    });
                    if (result.ok)
                      void navigate(`/characters/${result.value.id}`);
                  }}
                >
                  {t("publicCharacters.add")}
                </button>
                <p className="mt-3 text-sm leading-6 text-muted">
                  {t("publicCharacters.addHelp")}
                </p>
                <ApiFeedback error={copy.error} />
                {canTakeDown && (
                  <div className="mt-3 border-t border-line pt-3">
                    <ConfirmDialog
                      trigger={
                        <>
                          <EyeOff size={18} aria-hidden="true" />
                          {t("publicCharacters.takeDown")}
                        </>
                      }
                      triggerClassName="character-delete-action sidebar-action"
                      title={t("publicCharacters.takeDownTitle")}
                      confirm={t("publicCharacters.takeDown")}
                      danger
                      busy={takeDown.busy}
                      onConfirm={async () => {
                        const result = await takeDown.submit({
                          operation: "publicCharacter.takeDown",
                          id: character.id,
                        });
                        if (result.ok)
                          void navigate("/characters?tab=discover");
                        return result.ok;
                      }}
                    >
                      <p>
                        {t("publicCharacters.takeDownHelp", {
                          name: character.name,
                          author,
                        })}
                      </p>
                      <ApiFeedback error={takeDown.error} />
                    </ConfirmDialog>
                  </div>
                )}
              </>
            )}
          </div>
          <CharacterInformation character={character} lore={lore} />
        </div>
      </div>
    </section>
  );
}
