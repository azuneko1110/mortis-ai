package com.mortisai.legacyimport;

import com.mortisai.legacyimport.ImportReceipt.IdMapping;
import com.mortisai.legacyimport.LegacySnapshot.*;
import jakarta.validation.Validator;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.function.Function;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

@Service
public class LegacyImportService {
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final Validator validator;

    public LegacyImportService(JdbcTemplate jdbc, ObjectMapper json, Validator validator) {
        this.jdbc = jdbc;
        this.json = json;
        this.validator = validator;
    }

    @Transactional
    public ImportReceipt importSnapshot(LegacySnapshot input) {
        UUID owner = com.mortisai.security.CurrentUser.id();
        validate(input);
        // Canonical lists ignore character/conversation array order and cross-chat
        // interleaving, but retain source order among equal-time messages in a chat.
        var snapshot = new LegacySnapshot(
                1,
                input.characters().stream()
                        .sorted(Comparator.comparing(LegacyCharacter::id))
                        .toList(),
                input.conversations().stream()
                        .sorted(Comparator.comparing(LegacyConversation::id))
                        .toList(),
                input.messages().stream()
                        .sorted(Comparator.comparing(LegacyMessage::conversationId)
                                .thenComparing(LegacyMessage::createdAt))
                        .toList());
        byte[] digest;
        try {
            digest = MessageDigest.getInstance("SHA-256").digest(json.writeValueAsBytes(snapshot));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
        String fingerprint = HexFormat.of().formatHex(digest);
        // PostgreSQL transaction lock serializes identical imports, including the
        // first request when no receipt row exists. A hash collision only waits.
        jdbc.queryForList("SELECT pg_advisory_xact_lock(?)", OwnedImportRepository.lockKey(owner, fingerprint));
        var saved = jdbc.queryForList(
                "SELECT response FROM legacy_import_receipts WHERE owner_id=? AND fingerprint = ?",
                String.class,
                owner,
                fingerprint);
        if (!saved.isEmpty()) {
            var receipt = json.readValue(saved.getFirst(), ImportReceipt.class);
            validateReplay(owner, receipt);
            return receipt.replay();
        }

        rejectOverlap(
                "character",
                snapshot.characters().stream().map(LegacyCharacter::id).toList());
        rejectOverlap(
                "conversation",
                snapshot.conversations().stream().map(LegacyConversation::id).toList());
        rejectOverlap(
                "message", snapshot.messages().stream().map(LegacyMessage::id).toList());
        var characters = mappings(snapshot.characters(), LegacyCharacter::id);
        var conversations = mappings(snapshot.conversations(), LegacyConversation::id);
        var messages = mappings(snapshot.messages(), LegacyMessage::id);
        jdbc.batchUpdate(
                "INSERT INTO characters(owner_id,id,name,description,avatar,personality,system_prompt,created_at,updated_at,example_dialogues) VALUES (?,?,?,?,?,?,?,?,?,?::jsonb)",
                snapshot.characters().stream()
                        .map(item -> new Object[] {
                            owner,
                            characters.get(item.id()),
                            item.name(),
                            item.description(),
                            item.avatar(),
                            item.personality(),
                            item.systemPrompt(),
                            utc(item.createdAt()),
                            utc(item.updatedAt()),
                            json.writeValueAsString(
                                    item.exampleDialogues() == null ? List.of() : item.exampleDialogues())
                        })
                        .toList());
        jdbc.batchUpdate(
                "INSERT INTO conversations(owner_id,id,title,character_id,created_at,updated_at) VALUES (?,?,?,?,?,?)",
                snapshot.conversations().stream()
                        .map(item -> new Object[] {
                            owner,
                            conversations.get(item.id()),
                            item.title(),
                            item.characterId() == null ? null : characters.get(item.characterId()),
                            utc(item.createdAt()),
                            utc(item.updatedAt())
                        })
                        .toList());
        Map<String, Instant> last = new HashMap<>();
        int adjusted = 0;
        List<Object[]> messageRows = new ArrayList<>();
        for (var item : snapshot.messages()) {
            Instant at = item.createdAt();
            Instant previous = last.get(item.conversationId());
            if (previous != null && !at.isAfter(previous)) {
                at = previous.plusNanos(1000);
                adjusted++;
            }
            last.put(item.conversationId(), at);
            messageRows.add(new Object[] {
                messages.get(item.id()),
                conversations.get(item.conversationId()),
                item.role().name(),
                item.content(),
                utc(at)
            });
        }
        jdbc.batchUpdate(
                "INSERT INTO messages(id,conversation_id,role,content,created_at) VALUES (?,?,?,?,?)", messageRows);
        last.forEach((id, at) -> jdbc.update(
                "UPDATE conversations SET updated_at = GREATEST(updated_at, ?) WHERE id = ?",
                utc(at),
                conversations.get(id)));
        var receipt = new ImportReceipt(
                fingerprint,
                Instant.now().truncatedTo(ChronoUnit.MICROS),
                false,
                adjusted,
                entries(characters),
                entries(conversations),
                entries(messages));
        jdbc.update(
                "INSERT INTO legacy_import_receipts(owner_id,fingerprint,response,created_at) VALUES (?,?,?,?)",
                owner,
                fingerprint,
                json.writeValueAsString(receipt),
                utc(receipt.importedAt()));
        var itemRows = new ArrayList<Object[]>();
        characters.forEach((id, mapped) -> itemRows.add(new Object[] {owner, "character", id, fingerprint, mapped}));
        conversations.forEach(
                (id, mapped) -> itemRows.add(new Object[] {owner, "conversation", id, fingerprint, mapped}));
        messages.forEach((id, mapped) -> itemRows.add(new Object[] {owner, "message", id, fingerprint, mapped}));
        int[] inserted = jdbc.batchUpdate(
                "INSERT INTO legacy_import_items(owner_id,entity_type,source_id,import_fingerprint,entity_id) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING",
                itemRows);
        if (Arrays.stream(inserted).anyMatch(count -> count == 0)) throw overlap();
        return receipt;
    }

    private void validateReplay(UUID owner, ImportReceipt receipt) {
        // A deleted target keeps its mapping. A surviving target must still belong to the receipt owner.
        var stored = jdbc.query(
                """
                SELECT i.entity_type,i.source_id,i.entity_id,COALESCE(ch.owner_id,c.owner_id,mc.owner_id) AS live_owner
                FROM legacy_import_items i
                LEFT JOIN characters ch ON i.entity_type='character' AND ch.id=i.entity_id
                LEFT JOIN conversations c ON i.entity_type='conversation' AND c.id=i.entity_id
                LEFT JOIN messages m ON i.entity_type='message' AND m.id=i.entity_id
                LEFT JOIN conversations mc ON mc.id=m.conversation_id
                WHERE i.owner_id=? AND i.import_fingerprint=?
                """,
                rs -> {
                    var groups = new HashMap<String, Set<IdMapping>>();
                    while (rs.next()) {
                        UUID liveOwner = rs.getObject("live_owner", UUID.class);
                        if (liveOwner != null && !owner.equals(liveOwner)) throw overlap();
                        groups.computeIfAbsent(rs.getString("entity_type"), unused -> new HashSet<>())
                                .add(new IdMapping(rs.getString("source_id"), rs.getObject("entity_id", UUID.class)));
                    }
                    return groups;
                },
                owner,
                receipt.fingerprint());
        for (var group : Map.of(
                        "character",
                        receipt.characters(),
                        "conversation",
                        receipt.conversations(),
                        "message",
                        receipt.messages())
                .entrySet()) {
            var mappings = stored.getOrDefault(group.getKey(), Set.of());
            if (mappings.size() != group.getValue().size() || !mappings.containsAll(group.getValue())) throw overlap();
        }
    }

    private void rejectOverlap(String type, List<String> ids) {
        if (ids.isEmpty()) return;
        var existing = new NamedParameterJdbcTemplate(jdbc)
                .queryForList(
                        "SELECT source_id FROM legacy_import_items WHERE owner_id=:owner AND entity_type = :type AND source_id IN (:ids)",
                        Map.of("owner", com.mortisai.security.CurrentUser.id(), "type", type, "ids", ids),
                        String.class);
        if (!existing.isEmpty()) throw overlap();
    }

    private static LegacyImportException overlap() {
        return new LegacyImportException(
                org.springframework.http.HttpStatus.CONFLICT,
                Map.of("snapshot", "contains previously imported source IDs; no records added"));
    }

    private void validate(LegacySnapshot input) {
        if (input == null) throw new LegacyImportException(Map.of("snapshot", "is required"));
        Map<String, String> errors = new TreeMap<>();
        validator
                .validate(input)
                .forEach(v -> errors.putIfAbsent(v.getPropertyPath().toString(), v.getMessage()));
        if (!errors.isEmpty()) throw new LegacyImportException(errors);
        if (input.characters().isEmpty()
                && input.conversations().isEmpty()
                && input.messages().isEmpty()) errors.put("snapshot", "must contain records");
        var characterIds = new HashSet<String>();
        for (int i = 0; i < input.characters().size(); i++) {
            var c = input.characters().get(i);
            String path = "characters[" + i + "]";
            unique(characterIds, c.id(), path, errors);
            dates(c.createdAt(), c.updatedAt(), path, errors);
            if (hasNul(c.name(), c.description(), c.personality(), c.systemPrompt()))
                errors.put(path, "must not contain NUL characters");
        }
        Map<String, LegacyConversation> conversationIds = new HashMap<>();
        for (int i = 0; i < input.conversations().size(); i++) {
            var c = input.conversations().get(i);
            String path = "conversations[" + i + "]";
            if (hasNul(c.id())) errors.put(path + ".id", "must not contain NUL characters");
            if (conversationIds.put(c.id(), c) != null) errors.put(path + ".id", "must be unique");
            dates(c.createdAt(), c.updatedAt(), path, errors);
            if (hasNul(c.title())) errors.put(path, "must not contain NUL characters");
            if (c.characterId() != null && !characterIds.contains(c.characterId()))
                errors.put(path + ".characterId", "must reference an imported character");
        }
        var messageIds = new HashSet<String>();
        for (int i = 0; i < input.messages().size(); i++) {
            var m = input.messages().get(i);
            String path = "messages[" + i + "]";
            unique(messageIds, m.id(), path, errors);
            if (!validDate(m.createdAt())) errors.put(path + ".createdAt", "must be a supported millisecond timestamp");
            if (hasNul(m.content())) errors.put(path, "must not contain NUL characters");
            var parent = conversationIds.get(m.conversationId());
            if (parent == null) errors.put(path + ".conversationId", "must reference an imported conversation");
            else if (m.createdAt().isBefore(parent.createdAt()) || m.createdAt().isAfter(parent.updatedAt()))
                errors.put(path + ".createdAt", "must be within conversation timestamps");
        }
        if (!errors.isEmpty()) throw new LegacyImportException(errors);
    }

    private static boolean hasNul(String... values) {
        return Arrays.stream(values).anyMatch(s -> s.indexOf(0) >= 0);
    }

    private static boolean validDate(Instant at) {
        return !at.isBefore(Instant.parse("0001-01-01T00:00:00Z"))
                && at.isBefore(Instant.parse("9999-12-31T23:59:59Z"))
                && at.equals(at.truncatedTo(ChronoUnit.MILLIS));
    }

    private static void dates(Instant created, Instant updated, String path, Map<String, String> errors) {
        if (!validDate(created) || !validDate(updated) || updated.isBefore(created))
            errors.put(path, "must have ordered millisecond timestamps");
    }

    private static void unique(Set<String> ids, String id, String path, Map<String, String> errors) {
        if (hasNul(id)) errors.put(path + ".id", "must not contain NUL characters");
        if (!ids.add(id)) errors.put(path + ".id", "must be unique");
    }

    private static <T> LinkedHashMap<String, UUID> mappings(List<T> values, Function<T, String> id) {
        var result = new LinkedHashMap<String, UUID>();
        values.forEach(value -> result.put(id.apply(value), UUID.randomUUID()));
        return result;
    }

    private static List<IdMapping> entries(Map<String, UUID> ids) {
        return ids.entrySet().stream()
                .map(e -> new IdMapping(e.getKey(), e.getValue()))
                .toList();
    }

    private static OffsetDateTime utc(Instant at) {
        return at.atOffset(ZoneOffset.UTC);
    }
}
