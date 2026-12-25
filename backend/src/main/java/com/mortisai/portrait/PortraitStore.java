package com.mortisai.portrait;

import static com.mortisai.portrait.Portraits.*;

import com.mortisai.common.exception.*;
import java.sql.Timestamp;
import java.time.Clock;
import java.util.*;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
@Transactional(readOnly = true)
public class PortraitStore {
    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final ApplicationEventPublisher events;

    public PortraitStore(JdbcTemplate jdbc, Clock clock, ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.events = events;
    }

    public void require(UUID character, boolean lock) {
        com.mortisai.security.OwnerAccess.character(jdbc, character, lock);
    }

    private RowMapper<ObjectRow> mapper() {
        return (rs, n) -> new ObjectRow(
                new Metadata(
                        rs.getObject("id", UUID.class),
                        rs.getObject("character_id", UUID.class),
                        rs.getString("expression"),
                        rs.getString("original_filename"),
                        rs.getString("content_type"),
                        rs.getInt("file_size"),
                        rs.getInt("width"),
                        rs.getInt("height"),
                        rs.getTimestamp("created_at").toInstant(),
                        rs.getTimestamp("updated_at").toInstant()),
                rs.getString("storage_key"));
    }

    public List<ObjectRow> list(UUID character) {
        require(character, false);
        return jdbc.query(
                "SELECT * FROM character_portraits WHERE character_id=? ORDER BY expression", mapper(), character);
    }

    /** The portraits of a public character, for any signed-in user. */
    public List<ObjectRow> listPublished(UUID character) {
        return jdbc.query("""
                SELECT p.* FROM character_portraits p JOIN characters c ON c.id=p.character_id
                JOIN app_users u ON u.id=c.owner_id
                WHERE c.id=? AND c.published_at IS NOT NULL AND u.status='ACTIVE' ORDER BY p.expression
                """, mapper(), character);
    }

    public ObjectRow find(UUID character, String expression) {
        require(character, false);
        return jdbc
                .query(
                        "SELECT * FROM character_portraits WHERE character_id=? AND expression=?",
                        mapper(),
                        character,
                        slot(expression))
                .stream()
                .findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("Portrait"));
    }

    public boolean enabled(UUID character) {
        require(character, false);
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT expression_variants_enabled FROM characters WHERE id=?", Boolean.class, character));
    }

    @Transactional
    public void settings(UUID character, Settings settings) {
        require(character, true);
        if (settings.expressionVariantsEnabled() == null)
            throw new InvalidReferenceException("Portrait setting is required.");
        jdbc.update(
                "UPDATE characters SET expression_variants_enabled=? WHERE id=?",
                settings.expressionVariantsEnabled(),
                character);
    }

    @Transactional
    public void reserve(UUID character, String key) {
        require(character, false);
        reserveCopy(key);
    }

    /** Reserves a key for a character that does not exist yet. */
    @Transactional
    public void reserveCopy(String key) {
        int inserted = jdbc.update(
                "INSERT INTO portrait_cleanup(storage_key,eligible_after) SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM character_portraits WHERE storage_key=?)",
                key,
                Timestamp.from(clock.instant().plusSeconds(3600)),
                key);
        if (inserted != 1) throw new PortraitStorageException();
    }

    /** Claims a reserved key. Must run in the transaction that creates the copied character. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void insertCopy(UUID character, Metadata source, String key) {
        if (jdbc.update("DELETE FROM portrait_cleanup WHERE storage_key=?", key) != 1)
            throw new PortraitStorageException();
        var now = Timestamp.from(clock.instant());
        // The author's filename may be personal, so copies get a neutral one.
        jdbc.update(
                "INSERT INTO character_portraits(id,character_id,expression,storage_key,original_filename,content_type,file_size,width,height,created_at,updated_at) VALUES (?,?,?,?,'portrait.png','image/png',?,?,?,?,?)",
                UUID.randomUUID(),
                character,
                source.expression(),
                key,
                source.fileSize(),
                source.width(),
                source.height(),
                now,
                now);
    }

    private void retire(String key) {
        jdbc.update(
                "INSERT INTO portrait_cleanup(storage_key,eligible_after) VALUES (?,?) ON CONFLICT(storage_key) DO UPDATE SET eligible_after=excluded.eligible_after",
                key,
                Timestamp.from(clock.instant()));
    }

    @Transactional
    public void failed(String key) {
        jdbc.update(
                "UPDATE portrait_cleanup SET eligible_after=? WHERE storage_key=?",
                Timestamp.from(clock.instant()),
                key);
        events.publishEvent(new Changed());
    }

    @Transactional
    public Metadata replace(UUID character, String expression, String key, String filename, Image image) {
        require(character, true);
        slot(expression);
        // Cleanup owns the same reservation lock: expired/crash-recovered uploads cannot commit missing files.
        if (jdbc.update("DELETE FROM portrait_cleanup WHERE storage_key=?", key) != 1)
            throw new PortraitStorageException();
        var old = jdbc.queryForList(
                "SELECT storage_key FROM character_portraits WHERE character_id=? AND expression=?",
                character,
                expression);
        UUID id = UUID.randomUUID();
        var now = Timestamp.from(clock.instant());
        jdbc.update(
                "INSERT INTO character_portraits(id,character_id,expression,storage_key,original_filename,content_type,file_size,width,height,created_at,updated_at) VALUES (?,?,?,?,?,'image/png',?,?,?,?,?) ON CONFLICT(character_id,expression) DO UPDATE SET id=excluded.id,storage_key=excluded.storage_key,original_filename=excluded.original_filename,content_type=excluded.content_type,file_size=excluded.file_size,width=excluded.width,height=excluded.height,updated_at=GREATEST(excluded.updated_at,character_portraits.updated_at+interval '1 microsecond')",
                id,
                character,
                expression,
                key,
                filename,
                image.bytes().length,
                image.width(),
                image.height(),
                now,
                now);
        old.forEach(row -> retire((String) row.get("storage_key")));
        events.publishEvent(new Changed());
        return find(character, expression).metadata();
    }

    @Transactional
    public void delete(UUID character, String expression) {
        require(character, true);
        var row = find(character, expression);
        jdbc.update("DELETE FROM character_portraits WHERE character_id=? AND expression=?", character, expression);
        retire(row.storageKey());
        events.publishEvent(new Changed());
    }

    @Transactional
    public void deletingCharacter(UUID character) {
        require(character, true);
        jdbc.queryForList("SELECT storage_key FROM character_portraits WHERE character_id=?", character)
                .forEach(row -> retire((String) row.get("storage_key")));
        events.publishEvent(new Changed());
    }
}
