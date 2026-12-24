-- Applied by explicit upgrade-schema while writers are stopped.
-- Storage of the removed character event feature. Nothing reads or writes it.
-- character_event_epochs (reset revision) and character_event_invitation_turns
-- (generation IDs retired by a complete reset) are still in use and stay.
DROP TABLE character_event_scenes;
DROP TABLE character_event_invitations;
DROP TABLE character_event_progress;
ALTER TABLE character_state_settings DROP COLUMN natural_event_invitations_enabled;
