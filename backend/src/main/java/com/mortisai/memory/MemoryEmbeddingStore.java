package com.mortisai.memory;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class MemoryEmbeddingStore {
    public record Snapshot(UUID id, UUID characterId, String category, String content) {
        public String hash() {
            return MemoryHash.content(category, content);
        }
    }

    private final JdbcTemplate jdbc;

    public MemoryEmbeddingStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Snapshot get(UUID id) {
        var rows = jdbc.query(
                "SELECT m.id,m.character_id,m.category,m.content FROM character_memories m JOIN characters c ON c.id=m.character_id WHERE m.id=? AND c.owner_id=?",
                (rs, n) -> new Snapshot(
                        rs.getObject(1, UUID.class), rs.getObject(2, UUID.class), rs.getString(3), rs.getString(4)),
                id,
                com.mortisai.security.CurrentUser.id());
        return rows.isEmpty() ? null : rows.getFirst();
    }

    public List<UUID> pending(UUID character, String model, int dimensions) {
        com.mortisai.security.OwnerAccess.character(jdbc, character, false);
        return jdbc.query(
                "SELECT m.id FROM character_memories m LEFT JOIN memory_embeddings e ON e.memory_id=m.id WHERE m.character_id=? AND (e.memory_id IS NULL OR e.embedding_model<>? OR e.embedding_dimension<>?) ORDER BY m.updated_at,m.id LIMIT 10",
                (rs, n) -> rs.getObject(1, UUID.class),
                character,
                model,
                dimensions);
    }

    public boolean matches(UUID id, String model, int dimensions, String hash) {
        if (get(id) == null) return false;
        return jdbc.queryForObject(
                        "SELECT count(*) FROM memory_embeddings WHERE memory_id=? AND embedding_model=? AND embedding_dimension=? AND content_hash=?",
                        Integer.class,
                        id,
                        model,
                        dimensions,
                        hash)
                > 0;
    }

    @Transactional
    public void save(Snapshot snapshot, String model, int dimensions, double[] vector) {
        var locked = jdbc.queryForList("SELECT id FROM character_memories WHERE id=? FOR UPDATE", snapshot.id());
        if (locked.isEmpty()) return;
        var current = get(snapshot.id());
        if (current == null) return;
        if (!current.hash().equals(snapshot.hash()) || !current.characterId().equals(snapshot.characterId())) return;
        if (vector.length != dimensions) throw new IllegalArgumentException("Vector dimensions mismatch");
        jdbc.update(
                "INSERT INTO memory_embeddings(memory_id,embedding_model,embedding_dimension,embedding_vector,content_hash) VALUES (?,?,?,?::vector,?) ON CONFLICT(memory_id) DO UPDATE SET embedding_model=excluded.embedding_model,embedding_dimension=excluded.embedding_dimension,embedding_vector=excluded.embedding_vector,content_hash=excluded.content_hash,updated_at=CURRENT_TIMESTAMP",
                snapshot.id(),
                model,
                dimensions,
                literal(vector),
                snapshot.hash());
    }

    public static String literal(double[] vector) {
        if (vector.length < 1 || vector.length > 3072) throw new IllegalArgumentException("Invalid vector");
        for (double value : vector) if (!Double.isFinite(value)) throw new IllegalArgumentException("Invalid vector");
        return Arrays.toString(vector);
    }
}
