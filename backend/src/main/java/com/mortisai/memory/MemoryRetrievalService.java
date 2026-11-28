package com.mortisai.memory;

import com.mortisai.generation.*;
import java.util.*;
import org.slf4j.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

@Service
public class MemoryRetrievalService {
    private static final Logger log = LoggerFactory.getLogger(MemoryRetrievalService.class);
    private final SemanticSettings settings;
    private final EmbeddingProvider provider;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public MemoryRetrievalService(
            SemanticSettings settings, EmbeddingProvider provider, JdbcTemplate jdbc, ObjectMapper json) {
        this.settings = settings;
        this.provider = provider;
        this.jdbc = jdbc;
        this.json = json;
    }

    public ConversationContextBuilder.Context retrieve(
            UUID character, String query, ConversationContextBuilder.Context fallback, Cancellation cancellation) {
        if (!settings.enabled
                || character == null
                || query == null
                || query.isBlank()
                || query.length() > 16000
                || cancellation.isCancelled()) return fallback;
        com.mortisai.security.OwnerAccess.character(jdbc, character, false);
        try {
            if (jdbc.queryForObject(
                            "SELECT count(*) FROM memory_embeddings e JOIN character_memories m ON m.id=e.memory_id WHERE m.character_id=? AND e.embedding_model=? AND e.embedding_dimension=?",
                            Integer.class,
                            character,
                            provider.model(),
                            provider.dimensions())
                    == 0) return fallback;
            // 2,000 UTF-16 characters bounds even non-English token usage; one query per generation.
            String bounded = query.substring(0, Math.min(query.length(), 2000));
            if (Character.isHighSurrogate(bounded.charAt(bounded.length() - 1)))
                bounded = bounded.substring(0, bounded.length() - 1);
            var vector = provider.embed(bounded, cancellation);
            if (vector.length != provider.dimensions())
                throw new IllegalStateException("Query vector dimensions mismatch");
            var rows = jdbc.queryForList(
                    "SELECT m.category,m.content,m.id,m.updated_at,1-(e.embedding_vector <=> ?::vector) AS similarity FROM memory_embeddings e JOIN character_memories m ON m.id=e.memory_id WHERE m.character_id=? AND e.embedding_model=? AND e.embedding_dimension=? ORDER BY similarity DESC,m.updated_at DESC,m.id DESC LIMIT 8",
                    MemoryEmbeddingStore.literal(vector),
                    character,
                    provider.model(),
                    provider.dimensions());
            var chosen = new ArrayList<Map<String, String>>();
            for (var row : rows) {
                double similarity = ((Number) row.get("similarity")).doubleValue();
                if (!Double.isFinite(similarity) || similarity < settings.threshold) continue;
                chosen.add(Map.of("category", (String) row.get("category"), "content", (String) row.get("content")));
                if (json.writeValueAsString(chosen).length() > 4000) chosen.removeLast();
            }
            // A successful search with no relevant matches does not force recency memories.
            return fallback.withMemory(chosen.isEmpty() ? null : json.writeValueAsString(chosen));
        } catch (RuntimeException e) {
            log.warn(
                    "Semantic retrieval used recency fallback ({})",
                    e.getClass().getSimpleName());
            return fallback;
        }
    }
}
