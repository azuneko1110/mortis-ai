package com.mortisai.character;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "characters")
public class Character {
    @Id
    private UUID id;

    @Column(name = "owner_id", updatable = false)
    private UUID ownerId;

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

    @org.hibernate.annotations.JdbcTypeCode(org.hibernate.type.SqlTypes.JSON)
    @Column(name = "example_dialogues", nullable = false, columnDefinition = "jsonb")
    private java.util.List<ExampleDialogue> exampleDialogues = java.util.List.of();

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 8)
    private InitiativeLevel initiative = InitiativeLevel.MEDIUM;

    @Enumerated(EnumType.STRING)
    @Column(name = "expression_style", nullable = false, length = 16)
    private ExpressionStyle expressionStyle = ExpressionStyle.DIALOGUE;

    @Enumerated(EnumType.STRING)
    @Column(name = "response_length", nullable = false, length = 8)
    private ResponseLength responseLength = ResponseLength.MEDIUM;

    @Column(name = "internal_monologue_enabled", nullable = false)
    private boolean internalMonologueEnabled;

    @Column(name = "expression_variants_enabled", nullable = false)
    private boolean expressionVariantsEnabled;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    /** Set while every signed-in user can see this character. */
    @Column(name = "published_at")
    private Instant publishedAt;

    /** The original author's display name when this is a copy of a public character. */
    @Column(name = "copied_from_author", length = 80, updatable = false)
    private String copiedFromAuthor;

    protected Character() {}

    public Character(
            String name, String description, String avatar, String personality, String systemPrompt, Instant at) {
        id = UUID.randomUUID();
        createdAt = at;
        update(name, description, avatar, personality, systemPrompt, at);
    }

    public Character(
            UUID ownerId,
            String name,
            String description,
            String avatar,
            String personality,
            String systemPrompt,
            Instant at) {
        this(name, description, avatar, personality, systemPrompt, at);
        this.ownerId = java.util.Objects.requireNonNull(ownerId);
    }

    public UUID getOwnerId() {
        return ownerId;
    }

    public void update(
            String name, String description, String avatar, String personality, String systemPrompt, Instant at) {
        this.name = name;
        this.description = description;
        this.avatar = avatar;
        this.personality = personality;
        this.systemPrompt = systemPrompt;
        updatedAt = updatedAt == null || at.isAfter(updatedAt) ? at : updatedAt.plusNanos(1000);
    }

    public java.util.List<ExampleDialogue> getExampleDialogues() {
        return java.util.List.copyOf(exampleDialogues);
    }

    public void setExampleDialogues(java.util.List<ExampleDialogue> examples) {
        exampleDialogues = java.util.List.copyOf(examples);
    }

    public InitiativeLevel getInitiative() {
        return initiative;
    }

    public void setInitiative(InitiativeLevel initiative) {
        this.initiative = java.util.Objects.requireNonNull(initiative);
    }

    public ExpressionStyle getExpressionStyle() {
        return expressionStyle;
    }

    public ResponseLength getResponseLength() {
        return responseLength;
    }

    public boolean isInternalMonologueEnabled() {
        return internalMonologueEnabled;
    }

    public void setExpressionStyle(ExpressionStyle value) {
        expressionStyle = java.util.Objects.requireNonNull(value);
    }

    public void setResponseLength(ResponseLength value) {
        responseLength = java.util.Objects.requireNonNull(value);
    }

    public void setInternalMonologueEnabled(boolean value) {
        internalMonologueEnabled = value;
    }

    public Instant getPublishedAt() {
        return publishedAt;
    }

    public void publish(Instant at) {
        if (publishedAt == null) publishedAt = at;
    }

    public void unpublish() {
        publishedAt = null;
    }

    public String getCopiedFromAuthor() {
        return copiedFromAuthor;
    }

    public UUID getId() {
        return id;
    }

    public String getName() {
        return name;
    }

    public String getDescription() {
        return description;
    }

    public String getAvatar() {
        return avatar;
    }

    public String getPersonality() {
        return personality;
    }

    public String getSystemPrompt() {
        return systemPrompt;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
