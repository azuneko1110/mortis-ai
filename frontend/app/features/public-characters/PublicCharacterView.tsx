import { useAccount } from "~/lib/auth/account";
import { useEffect, useId, useRef } from "react";
import { ArrowLeft, EyeOff } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { ConfirmDialog } from "~/components/common/ConfirmDialog";
import { useActionMutation } from "~/lib/api/useActionMutation";
import type { Character } from "../characters/types/character";
import { CharacterPicture } from "../characters/components/CharacterPicture";
import { displaySize } from "../characters/components/characterDisplay";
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
      className="character-detail min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-9"
    >
      <div className="mx-auto w-full max-w-[1280px]">
        <Link
          to="/characters?tab=discover"
          className={`mb-5 inline-flex min-h-11 items-center gap-2 rounded-control text-sm text-muted hover:text-ink ${account ? "max-md:hidden" : ""}`}
        >
          <ArrowLeft size={18} aria-hidden="true" />
          {t("publicCharacters.back")}
        </Link>
        <div className="character-detail-grid">
          <div className="character-detail-side">
            <div className="character-cover">
              <CharacterPicture
                avatar={character.avatar}
                priority="high"
                portrait={{
                  sources: portrait
                    ? [
                        publicPortraitUrl(character.id, portrait),
                        publicPortraitUrl(character.id, portrait, true),
                      ]
                    : [],
                  alt: t("portraits.avatarAlt", { name: character.name }),
                }}
              />
            </div>
          </div>
          <div className="character-detail-main">
            <div className="character-profile min-w-0 lg:mb-8">
              <h1
                id={id}
                ref={heading}
                tabIndex={-1}
                style={displaySize(character.name)}
                className="text-[min(var(--display-size),3.25rem)] font-bold leading-[1.05] tracking-tight outline-none [overflow-wrap:anywhere] lg:text-[length:var(--display-size)]"
              >
                {character.name}
              </h1>
              <p className="mt-3 text-sm text-muted [overflow-wrap:anywhere]">
                {mine
                  ? t("publicCharacters.mine")
                  : t("publicCharacters.by", { author })}
              </p>
              <div className="max-w-md">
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
            </div>
            <CharacterInformation character={character} lore={lore} />
          </div>
        </div>
      </div>
    </section>
  );
}
