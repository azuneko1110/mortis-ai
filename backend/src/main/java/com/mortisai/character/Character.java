package com.mortisai.character;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Enumerated;
import jakarta.persistence.EnumType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "characters")
public class Character {
    @Id
    private UUID id;
    @Column(nullable = false, length = 80)
    private String name;
    @Column(nullable = false, length = 500)
    private String description;
    @Column(length = 16)
    private String avatar;
    @Column(nullable = false, length = 2000)
    private String personality;
    @Column(name = "system_prompt", nullable = false, length = 4000)
    private String systemPrompt;
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 8)
    private InitiativeLevel initiative = InitiativeLevel.MEDIUM;
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;
    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected Character() {}

    public Character(String name, String description, String avatar, String personality, String systemPrompt, Instant at) {
        id = UUID.randomUUID();
        createdAt = at;
        update(name, description, avatar, personality, systemPrompt, at);
    }

    public void update(String name, String description, String avatar, String personality, String systemPrompt, Instant at) {
        this.name = name;
        this.description = description;
        this.avatar = avatar;
        this.personality = personality;
        this.systemPrompt = systemPrompt;
        updatedAt = updatedAt == null || at.isAfter(updatedAt) ? at : updatedAt.plusNanos(1000);
    }

    public InitiativeLevel getInitiative() { return initiative; }
    public void setInitiative(InitiativeLevel initiative) { this.initiative = java.util.Objects.requireNonNull(initiative); }

    public UUID getId() { return id; }
    public String getName() { return name; }
    public String getDescription() { return description; }
    public String getAvatar() { return avatar; }
    public String getPersonality() { return personality; }
    public String getSystemPrompt() { return systemPrompt; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
}
