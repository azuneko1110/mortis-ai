package com.mortisai.characterevent;

import com.mortisai.characterevent.CharacterEvent.Definition;
import com.mortisai.common.exception.ResourceNotFoundException;
import java.util.*;
import org.springframework.stereotype.Component;

/** Immutable registration through trusted Definition beans. Generic milestones are opt-in. */
@Component
public class CharacterEventRegistry {
    private final Map<String, Definition> definitions;
    private final Map<String, Map<Integer, Definition>> versions;

    public CharacterEventRegistry(List<Definition> registered) {
        var indexed = new TreeMap<String, Definition>();
        var archive = new TreeMap<String, Map<Integer, Definition>>();
        for (var definition : registered) {
            var existing = indexed.get(definition.id());
            if (existing != null && !Objects.equals(existing.characterId(), definition.characterId()))
                throw new IllegalArgumentException("Event versions must retain character scope.");
            if (archive.computeIfAbsent(definition.id(), ignored -> new TreeMap<>())
                            .putIfAbsent(definition.version(), definition)
                    != null) throw new IllegalArgumentException("Duplicate event ID/version.");
            if (existing == null || existing.version() < definition.version()) indexed.put(definition.id(), definition);
        }
        var snapshots = new TreeMap<String, Map<Integer, Definition>>();
        archive.forEach((id, items) -> snapshots.put(id, Map.copyOf(items)));
        versions = Map.copyOf(snapshots);
        for (var definition : registered) {
            if (!indexed.keySet().containsAll(definition.prerequisites()))
                throw new IllegalArgumentException("Unknown prerequisite event.");
        }
        var graph = new TreeMap<String, Set<String>>();
        for (var definition : registered)
            graph.computeIfAbsent(definition.id(), ignored -> new HashSet<>()).addAll(definition.prerequisites());
        var visited = new HashSet<String>();
        for (var id : indexed.keySet()) visit(id, graph, new HashSet<>(), visited);
        definitions = Collections.unmodifiableMap(indexed);
    }

    private static void visit(
            String id, Map<String, Set<String>> definitions, Set<String> visiting, Set<String> visited) {
        if (visited.contains(id)) return;
        if (!visiting.add(id)) throw new IllegalArgumentException("Cyclic event prerequisites.");
        for (var prerequisite : definitions.get(id)) visit(prerequisite, definitions, visiting, visited);
        visiting.remove(id);
        visited.add(id);
    }

    public List<Definition> forCharacter(UUID character) {
        return definitions.values().stream()
                .filter(definition -> visible(definition, character))
                .toList();
    }

    public Definition require(UUID character, String id) {
        var definition = id == null ? null : definitions.get(id);
        if (definition == null || !visible(definition, character))
            throw new ResourceNotFoundException("Character event");
        return definition;
    }

    /** A character-scoped progression story replaces any generic milestone for the same stage. */
    private boolean visible(Definition definition, UUID character) {
        if (!definition.appliesTo(character)) return false;
        if (definition.characterId() != null || definition.type() != CharacterEvent.Type.RELATIONSHIP_PROGRESSION)
            return true;
        return definitions.values().stream()
                .noneMatch(other -> character.equals(other.characterId())
                        && other.type() == CharacterEvent.Type.RELATIONSHIP_PROGRESSION
                        && other.requiredStage() == definition.requiredStage());
    }
    /** An existing attempt pins its registered definition; missing archives retain mismatch safeguards. */
    public Definition forVersion(UUID character, String id, int version) {
        var latest = require(character, id);
        return versions.get(id).getOrDefault(version, latest);
    }
}
