import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Switch } from "~/components/common/Switch";
export function NaturalInvitationSettings({
  enabled,
  saved,
  onChange,
}: {
  enabled: boolean;
  saved: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId(),
    { t } = useTranslation();
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="mt-5 border-t border-border-subtle pt-4"
    >
      <h3
        id={`${id}-title`}
        className="text-sm font-semibold text-text-primary"
      >
        {t("invitations.settingsTitle")}
      </h3>
      <p
        id={`${id}-description`}
        className="mt-2 text-sm leading-6 text-text-secondary"
      >
        {t("invitations.settingsDescription")}
      </p>
      <div className="mt-3">
        <Switch
          name="naturalEventInvitationsEnabled"
          value="true"
          checked={enabled}
          onChange={(event) => onChange(event.currentTarget.checked)}
          label={t("invitations.enable")}
          aria-describedby={`${id}-description ${id}-status`}
        />
        {!enabled && (
          <input
            type="hidden"
            name="naturalEventInvitationsEnabled"
            value="false"
          />
        )}
      </div>
      <p id={`${id}-status`} className="mt-1 text-sm text-text-secondary">
        {t(saved ? "invitations.savedEnabled" : "invitations.savedDisabled")}
      </p>
      <p className="mt-2 text-sm leading-6 text-text-secondary">
        {t("invitations.consentHelp")}
      </p>
      {enabled !== saved && (
        <p className="mt-2 text-sm text-text-secondary">
          {t("basicProgression.afterSave")}
        </p>
      )}
    </section>
  );
}
