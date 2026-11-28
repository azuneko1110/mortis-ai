package com.mortisai.memory;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "character_memories")
public class CharacterMemory {
    @Id
    private UUID id;

    @Column(name = "character_id", nullable = false)
    private UUID characterId;

    @Column(name = "conversation_id")
    private UUID conversationId;

    @Column(nullable = false, length = 32)
    private String category;

    @Column(nullable = false, length = 1000)
    private String content;

    @Column(name = "normalized_content", nullable = false, length = 1000)
    private String normalizedContent;

    @Column(nullable = false, length = 8)
    private String source;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected CharacterMemory() {}
}
