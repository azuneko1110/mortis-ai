package com.mortisai.conversation;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "conversations")
public class Conversation {
    @Id
    private UUID id;

    @Column(name = "owner_id", updatable = false)
    private UUID ownerId;

    @Column(nullable = false, length = 160)
    private String title;

    @Column(name = "character_id")
    private UUID characterId;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected Conversation() {}

    public Conversation(String title, UUID characterId, Instant at) {
        id = UUID.randomUUID();
        this.title = title;
        this.characterId = characterId;
        createdAt = at;
        updatedAt = at;
    }

    public Conversation(UUID ownerId, String title, UUID characterId, Instant at) {
        this(title, characterId, at);
        this.ownerId = java.util.Objects.requireNonNull(ownerId);
    }

    public UUID getOwnerId() {
        return ownerId;
    }

    // Match frontend semantics: renaming does not reorder a conversation.
    public void rename(String title) {
        this.title = title;
    }

    public void recordMessage(Instant at) {
        updatedAt = at.isAfter(updatedAt) ? at : updatedAt.plusNanos(1000);
    }

    public UUID getId() {
        return id;
    }

    public String getTitle() {
        return title;
    }

    public UUID getCharacterId() {
        return characterId;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
