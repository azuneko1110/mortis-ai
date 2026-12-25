import { Globe, GlobeLock } from "lucide-react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { ApiFeedback } from "~/components/common/ApiFeedback";
import { ConfirmDialog } from "~/components/common/ConfirmDialog";
import { useActionMutation } from "~/lib/api/useActionMutation";
import { useIsGuest } from "~/lib/auth/account";
import type { Character } from "../characters/types/character";

/** Publishing controls on the owner's character page. */
export function PublishCharacter({ character }: { character: Character }) {
  const { t } = useTranslation();
  const mutation = useActionMutation();
  const guest = useIsGuest();
  const { id, name } = character;
  if (character.copiedFromAuthor)
    return (
      <p className="px-3 text-sm leading-6 text-muted [overflow-wrap:anywhere]">
        {t("publicCharacters.copiedFrom", {
          author: character.copiedFromAuthor,
        })}
      </p>
    );
  if (guest) return null;
  if (character.publishedAt)
    return (
      <>
        <Link
          to={`/discover/${encodeURIComponent(id)}`}
          className="sidebar-action character-management-action gap-2 font-medium"
        >
          <Globe size={18} className="shrink-0" aria-hidden="true" />
          {t("publicCharacters.viewPublic")}
        </Link>
        <ConfirmDialog
          trigger={
            <>
              <GlobeLock size={18} className="shrink-0" aria-hidden="true" />
              {t("publicCharacters.unpublish")}
            </>
          }
          triggerClassName="sidebar-action character-management-action gap-2 font-medium"
          title={t("publicCharacters.unpublishTitle")}
          confirm={t("publicCharacters.unpublish")}
          busy={mutation.busy}
          onConfirm={async () =>
            (await mutation.submit({ operation: "character.unpublish", id })).ok
          }
        >
          <p>{t("publicCharacters.unpublishHelp", { name })}</p>
          <ApiFeedback error={mutation.error} />
        </ConfirmDialog>
      </>
    );
  return (
    <ConfirmDialog
      trigger={
        <>
          <Globe size={18} className="shrink-0" aria-hidden="true" />
          {t("publicCharacters.publish")}
        </>
      }
      triggerClassName="sidebar-action character-management-action gap-2 font-medium"
      title={t("publicCharacters.publishTitle", { name })}
      confirm={t("publicCharacters.publish")}
      busy={mutation.busy}
      onConfirm={async () =>
        (await mutation.submit({ operation: "character.publish", id })).ok
      }
    >
      <p>{t("publicCharacters.publishHelp")}</p>
      <dl className="space-y-3">
        <div>
          <dt className="font-medium text-ink">
            {t("publicCharacters.becomesPublic")}
          </dt>
          <dd>{t("publicCharacters.publicParts")}</dd>
        </div>
        <div>
          <dt className="font-medium text-ink">
            {t("publicCharacters.staysPrivate")}
          </dt>
          <dd>{t("publicCharacters.privateParts")}</dd>
        </div>
      </dl>
      <p className="font-medium text-ink">
        {t("publicCharacters.publishWarning")}
      </p>
      <ApiFeedback error={mutation.error} />
    </ConfirmDialog>
  );
}
