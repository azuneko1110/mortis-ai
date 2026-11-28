package com.mortisai.memory;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/characters/{characterId}")
public class SemanticMemoryController {
    public record ExtractionRequest(@NotNull UUID requestId) {}

    private final MemoryService memories;
    private final SemanticSettings settings;
    private final EmbeddingProvider provider;
    private final MemoryEmbeddingIndexer indexer;
    private final MemoryLlmExtractor extractor;
    private final MemoryLlmStore jobs;
    private final JdbcTemplate jdbc;

    public SemanticMemoryController(
            MemoryService memories,
            SemanticSettings settings,
            EmbeddingProvider provider,
            MemoryEmbeddingIndexer indexer,
            MemoryLlmExtractor extractor,
            MemoryLlmStore jobs,
            JdbcTemplate jdbc) {
        this.memories = memories;
        this.settings = settings;
        this.provider = provider;
        this.indexer = indexer;
        this.extractor = extractor;
        this.jobs = jobs;
        this.jdbc = jdbc;
    }

    @GetMapping("/memory-capabilities")
    public Map<String, Object> capabilities(@PathVariable UUID characterId) {
        memories.requireCharacter(characterId, false);
        int total = jdbc.queryForObject(
                "SELECT count(*) FROM character_memories WHERE character_id=?", Integer.class, characterId);
        int indexed = jdbc.queryForObject(
                "SELECT count(*) FROM memory_embeddings e JOIN character_memories m ON m.id=e.memory_id WHERE m.character_id=? AND e.embedding_model=? AND e.embedding_dimension=?",
                Integer.class,
                characterId,
                provider.model(),
                provider.dimensions());
        return Map.of(
                "semanticEnabled",
                settings.enabled,
                "embeddingModel",
                provider.model(),
                "dimensions",
                provider.dimensions(),
                "indexed",
                indexed,
                "total",
                total,
                "jobs",
                jobs.latest(characterId));
    }

    @PostMapping("/memory-embeddings/backfill")
    public ResponseEntity<Map<String, Boolean>> backfill(@PathVariable UUID characterId) {
        memories.requireCharacter(characterId, false);
        if (!settings.enabled)
            throw new com.mortisai.common.exception.InvalidReferenceException("Semantic memory is disabled.");
        return ResponseEntity.accepted().body(Map.of("accepted", indexer.backfill(characterId)));
    }

    @PostMapping("/memory-extractions")
    public ResponseEntity<MemoryLlmStore.Job> extract(
            @PathVariable UUID characterId, @Valid @RequestBody ExtractionRequest input) {
        return ResponseEntity.accepted().body(extractor.submit(characterId, input.requestId()));
    }
}
