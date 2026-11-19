package com.mortisai.characterevent;

import com.mortisai.characterevent.CharacterEvent.Definition;
import com.mortisai.common.exception.ResourceNotFoundException;
import java.util.*;
import org.springframework.stereotype.Component;

/** Immutable registration through trusted Definition beans. The production catalog is initially empty. */
@Component
public class CharacterEventRegistry {
    private final Map<String, Definition> definitions;
    public CharacterEventRegistry(List<Definition> registered) {
        var indexed = new TreeMap<String, Definition>();
        for (var definition : registered) {
            if (indexed.putIfAbsent(definition.id(), definition) != null)
                throw new IllegalArgumentException("Duplicate event ID.");
        }
        for (var definition : indexed.values()) {
            if (!indexed.keySet().containsAll(definition.prerequisites()))
                throw new IllegalArgumentException("Unknown prerequisite event.");
        }
        var visited = new HashSet<String>();
        for (var id : indexed.keySet()) visit(id, indexed, new HashSet<>(), visited);
        definitions = Collections.unmodifiableMap(indexed);
    }
    private static void visit(String id, Map<String, Definition> definitions, Set<String> visiting, Set<String> visited) {
        if (visited.contains(id)) return;
        if (!visiting.add(id)) throw new IllegalArgumentException("Cyclic event prerequisites.");
        for (var prerequisite : definitions.get(id).prerequisites()) visit(prerequisite, definitions, visiting, visited);
        visiting.remove(id);
        visited.add(id);
    }
    public List<Definition> forCharacter(UUID character) {
        return definitions.values().stream().filter(definition -> definition.appliesTo(character)).toList();
    }
    public Definition require(UUID character, String id) {
        var definition = id == null ? null : definitions.get(id);
        if (definition == null || !definition.appliesTo(character)) throw new ResourceNotFoundException("Character event");
        return definition;
    }
}
