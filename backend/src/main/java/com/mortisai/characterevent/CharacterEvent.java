package com.mortisai.characterevent;

import com.mortisai.characterstate.CharacterState.Stage;
import com.mortisai.characterstate.CharacterState.View;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;

/** Server-owned definitions and receipts; no client-supplied relationship values. */
public final class CharacterEvent {
    private CharacterEvent() {}

    public enum Type {
        STORY,
        RELATIONSHIP_PROGRESSION
    }

    public enum Status {
        LOCKED,
        AVAILABLE,
        IN_PROGRESS,
        COMPLETED
    }

    public record Outcome(int familiarityDelta, int trustDelta, Stage promotion) {
        public Outcome {
            if (familiarityDelta < -100 || familiarityDelta > 100 || trustDelta < -100 || trustDelta > 100)
                throw new IllegalArgumentException("Event rewards must be bounded to -100..100.");
        }
    }

    public record Choice(String id, String text, String outcomeKey) {
        public Choice {
            identifier(id);
            identifier(outcomeKey);
            content(text, 500);
        }
    }

    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    public record Block(String type, String speaker, String text) {
        public Block {
            content(text, 4000);
            if (!("narration".equals(type) && speaker == null)
                    && !("dialogue".equals(type) && "character".equals(speaker)))
                throw new IllegalArgumentException("Unsupported authored event block.");
        }

        public static Block narration(String text) {
            return new Block("narration", null, text);
        }

        public static Block dialogue(String text) {
            return new Block("dialogue", "character", text);
        }
    }

    public record LocalizedContent(String title, List<Block> blocks, Map<String, String> choices) {
        public LocalizedContent {
            content(title, 160);
            blocks = List.copyOf(blocks);
            choices = Map.copyOf(choices);
            if (blocks.isEmpty()
                    || blocks.size() > 32
                    || blocks.stream().mapToInt(b -> b.text().length()).sum() > 8000
                    || choices.size() > 32)
                throw new IllegalArgumentException("Invalid authored event content bounds.");
            choices.forEach((key, text) -> {
                identifier(key);
                content(text, 500);
            });
        }
    }
    /** Complete authored language bundles; UI translations never translate story text. */
    public record Content(String defaultLanguage, Map<String, LocalizedContent> locales) {
        public Content {
            locales = Map.copyOf(locales);
            if (locales.isEmpty()
                    || !Set.of("en", "zh-CN").containsAll(locales.keySet())
                    || !locales.containsKey(defaultLanguage))
                throw new IllegalArgumentException("Invalid authored event languages.");
        }

        public LocalizedContent fallback() {
            return locales.get(defaultLanguage);
        }

        public Map<String, String> titles() {
            var result = new TreeMap<String, String>();
            locales.forEach((language, value) -> result.put(language, value.title()));
            return Map.copyOf(result);
        }
    }

    public record Presentation(
            String title,
            String introduction,
            List<Choice> choices,
            Map<String, String> outcomeNarration,
            Content sceneContent,
            Map<String, Content> outcomeContent) {
        public Presentation(
                String title, String introduction, List<Choice> choices, Map<String, String> outcomeNarration) {
            this(title, introduction, choices, outcomeNarration, null, Map.of());
        }

        public Presentation {
            content(title, 160);
            content(introduction, 4000);
            choices = List.copyOf(choices);
            outcomeNarration = Map.copyOf(outcomeNarration);
            outcomeContent = Map.copyOf(outcomeContent);
            if (choices.isEmpty() || choices.size() > 32 || outcomeNarration.size() > 32 || outcomeContent.size() > 32)
                throw new IllegalArgumentException("Invalid event presentation bounds.");
            var ids = new HashSet<String>();
            for (var choice : choices)
                if (!ids.add(choice.id())) throw new IllegalArgumentException("Duplicate event choice ID.");
            outcomeNarration.forEach((key, text) -> {
                identifier(key);
                content(text, 4000);
            });
            if (sceneContent != null) {
                if (!title.equals(sceneContent.fallback().title()))
                    throw new IllegalArgumentException("Inconsistent authored title.");
                for (var locale : sceneContent.locales().values())
                    if (!locale.choices().keySet().equals(ids))
                        throw new IllegalArgumentException("Incomplete authored choices.");
            }
            outcomeContent.forEach((key, value) -> {
                identifier(key);
                if (sceneContent == null
                        || !value.defaultLanguage().equals(sceneContent.defaultLanguage())
                        || !value.locales()
                                .keySet()
                                .equals(sceneContent.locales().keySet()))
                    throw new IllegalArgumentException("Incomplete authored outcome languages.");
                for (var locale : value.locales().values())
                    if (!locale.choices().isEmpty())
                        throw new IllegalArgumentException("Outcome cannot contain choices.");
            });
        }
    }

    public record Invitation(Content content, EventInvitationPolicy.Trigger trigger) {
        public Invitation {
            Objects.requireNonNull(content);
            Objects.requireNonNull(trigger);
            for (var locale : content.locales().values())
                if (!locale.choices().isEmpty())
                    throw new IllegalArgumentException("Invitation content cannot contain event choices.");
        }
    }
    /**
     * Marks a definition whose attempts each get their own stored scene. Every choice is a fixed slot whose ID is
     * also its outcome ID, so scene text can vary per attempt while rewards stay server-owned.
     */
    public record Generation(Map<String, String> slotGuidance, Set<String> themeTags) {
        public Generation {
            slotGuidance = Map.copyOf(slotGuidance);
            themeTags = Set.copyOf(themeTags);
            if (slotGuidance.isEmpty() || slotGuidance.size() > 8 || themeTags.isEmpty() || themeTags.size() > 8)
                throw new IllegalArgumentException("Invalid scene generation bounds.");
            slotGuidance.forEach((slot, guidance) -> {
                identifier(slot);
                content(guidance, 200);
            });
            themeTags.forEach(CharacterEvent::identifier);
        }
    }

    /** A null characterId applies to any owned character. Definitions contain no executable client input. */
    public record Definition(
            String id,
            int version,
            UUID characterId,
            Stage requiredStage,
            int minimumFamiliarity,
            int minimumTrust,
            Set<String> prerequisites,
            Type type,
            Map<String, Outcome> outcomes,
            Presentation presentation,
            Invitation invitation,
            Generation generation) {
        public Definition(
                String id,
                int version,
                UUID characterId,
                Stage requiredStage,
                int minimumFamiliarity,
                int minimumTrust,
                Set<String> prerequisites,
                Type type,
                Map<String, Outcome> outcomes,
                Presentation presentation,
                Invitation invitation) {
            this(
                    id,
                    version,
                    characterId,
                    requiredStage,
                    minimumFamiliarity,
                    minimumTrust,
                    prerequisites,
                    type,
                    outcomes,
                    presentation,
                    invitation,
                    null);
        }

        public Definition(
                String id,
                int version,
                UUID characterId,
                Stage requiredStage,
                int minimumFamiliarity,
                int minimumTrust,
                Set<String> prerequisites,
                Type type,
                Map<String, Outcome> outcomes,
                Presentation presentation) {
            this(
                    id,
                    version,
                    characterId,
                    requiredStage,
                    minimumFamiliarity,
                    minimumTrust,
                    prerequisites,
                    type,
                    outcomes,
                    presentation,
                    null);
        }

        public Definition(
                String id,
                int version,
                UUID characterId,
                Stage requiredStage,
                int minimumFamiliarity,
                int minimumTrust,
                Set<String> prerequisites,
                Type type,
                Map<String, Outcome> outcomes) {
            this(
                    id,
                    version,
                    characterId,
                    requiredStage,
                    minimumFamiliarity,
                    minimumTrust,
                    prerequisites,
                    type,
                    outcomes,
                    null);
        }

        public Definition {
            identifier(id);
            Objects.requireNonNull(requiredStage);
            Objects.requireNonNull(type);
            prerequisites = Set.copyOf(prerequisites);
            outcomes = Map.copyOf(outcomes);
            if (version < 1
                    || minimumFamiliarity < 0
                    || minimumFamiliarity > 100
                    || minimumTrust < 0
                    || minimumTrust > 100
                    || prerequisites.size() > 32
                    || outcomes.isEmpty()
                    || outcomes.size() > 32) throw new IllegalArgumentException("Invalid event definition bounds.");
            if (invitation != null && presentation == null)
                throw new IllegalArgumentException("Invitations require a playable event.");
            if (generation != null) {
                var choiceIds = presentation == null
                        ? null
                        : presentation.choices().stream().map(Choice::id).collect(java.util.stream.Collectors.toSet());
                if (presentation == null
                        || presentation.sceneContent() == null
                        || !generation.slotGuidance().keySet().equals(outcomes.keySet())
                        || !outcomes.keySet().equals(choiceIds)
                        || presentation.choices().stream().anyMatch(c -> !c.id().equals(c.outcomeKey())))
                    throw new IllegalArgumentException("Scene slots must match choices and outcomes one to one.");
            }
            if (presentation != null) {
                for (var choice : presentation.choices())
                    if (!outcomes.containsKey(choice.outcomeKey()))
                        throw new IllegalArgumentException("Choice references an unknown event outcome.");
                if (!outcomes.keySet()
                                .containsAll(presentation.outcomeNarration().keySet())
                        || !outcomes.keySet()
                                .containsAll(presentation.outcomeContent().keySet()))
                    throw new IllegalArgumentException("Narration references an unknown event outcome.");
            }
            prerequisites.forEach(CharacterEvent::identifier);
            if (prerequisites.contains(id)) throw new IllegalArgumentException("An event cannot require itself.");
            outcomes.forEach((key, outcome) -> {
                identifier(key);
                if (type == Type.RELATIONSHIP_PROGRESSION) {
                    if (outcome.promotion() == null || outcome.promotion().ordinal() != requiredStage.ordinal() + 1)
                        throw new IllegalArgumentException("Progression outcomes must promote exactly one stage.");
                } else if (outcome.promotion() != null) {
                    throw new IllegalArgumentException("Story outcomes cannot promote a stage.");
                }
            });
        }

        public boolean appliesTo(UUID character) {
            return characterId == null || characterId.equals(character);
        }

        public boolean eligible(View state, Set<String> completed) {
            return appliesTo(state.characterId())
                    && state.relationship().stage() == requiredStage
                    && state.relationship().familiarity() >= minimumFamiliarity
                    && state.relationship().trust() >= minimumTrust
                    && completed.containsAll(prerequisites);
        }
    }

    public record Progress(
            UUID characterId,
            String eventId,
            int definitionVersion,
            long epoch,
            UUID attemptId,
            Status status,
            Instant startedAt,
            Instant completedAt,
            String outcomeKey,
            long version) {}

    public record Availability(String eventId, int definitionVersion, long epoch, Status status, Progress progress) {}

    private static void content(String value, int maximum) {
        if (value == null || value.isBlank() || value.length() > maximum || value.indexOf(0) >= 0)
            throw new IllegalArgumentException("Invalid authored event text.");
    }

    static void identifier(String value) {
        if (value == null || !value.matches("[a-z][a-z0-9_.-]{0,79}"))
            throw new IllegalArgumentException("Invalid event identifier.");
    }
}
