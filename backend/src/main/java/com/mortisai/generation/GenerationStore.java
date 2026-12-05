package com.mortisai.generation;

import com.mortisai.character.CharacterRepository;
import com.mortisai.characterstate.CharacterState;
import com.mortisai.common.exception.ResourceNotFoundException;
import com.mortisai.conversation.ConversationRepository;
import com.mortisai.message.*;
import com.mortisai.message.dto.MessageRequest;
import com.mortisai.message.dto.MessageResponse;
import java.util.*;
import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class GenerationStore {
    // Both marker types reserve the same owner-scoped generation identity. Complete reset writes the first kind into
    // character_event_invitation_turns, a table kept from the retired event feature as the retired-key registry.
    private static final String RETIRED_KEY = """
            SELECT generation_id FROM character_event_invitation_turns
                WHERE generation_id=? AND owner_id=? AND status='DONE' AND completed_sequence IS NULL
            UNION ALL SELECT generation_id FROM character_turn_progression
                WHERE generation_id=? AND owner_id=? AND reason='COMPLETE_RESET'
            """;
    /** Preserve old owned receipt IDs; namespace new client keys across accounts. */
    public UUID key(UUID conversation, UUID clientKey) {
        UUID owner = com.mortisai.security.CurrentUser.id();
        if (jdbc.queryForObject(
                """
                SELECT EXISTS(
                    SELECT g.request_id FROM chat_generations g JOIN conversations c ON c.id=g.conversation_id
                        WHERE g.request_id=? AND c.id=? AND c.owner_id=?
                    UNION ALL
                """ + RETIRED_KEY + ")",
                Boolean.class,
                clientKey,
                conversation,
                owner,
                clientKey,
                owner,
                clientKey,
                owner)) return clientKey;
        try {
            byte[] hash = java.security.MessageDigest.getInstance("SHA-256")
                    .digest((com.mortisai.security.CurrentUser.id() + "\n" + clientKey)
                            .getBytes(java.nio.charset.StandardCharsets.UTF_8));
            var bytes = java.nio.ByteBuffer.wrap(hash);
            return new UUID(bytes.getLong(), bytes.getLong());
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is required.");
        }
    }

    public record Start(
            MessageResponse user,
            MessageResponse assistant,
            ConversationContextBuilder.Context context,
            UUID characterId) {}

    private final ConversationRepository conversations;
    private final CharacterRepository characters;
    private final MessageRepository messages;
    private final MessageService service;
    private final JdbcTemplate jdbc;
    private final com.mortisai.progression.ProgressionScope progression;
    private final com.mortisai.progression.ConversationProgressionStore progressionStore;
    private final ConversationContextBuilder builder;
    private final LlmSettings settings;
    private final com.mortisai.memory.MemoryService memories;
    private final com.mortisai.characterstate.CharacterStateService states;
    /** Null only in unit tests that wire the store by hand; image messages are then refused. */
    private final com.mortisai.chatimage.ChatImageStore images;

    public GenerationStore(
            ConversationRepository conversations,
            CharacterRepository characters,
            MessageRepository messages,
            MessageService service,
            JdbcTemplate jdbc,
            ConversationContextBuilder builder,
            LlmSettings settings,
            com.mortisai.memory.MemoryService memories,
            com.mortisai.characterstate.CharacterStateService states,
            com.mortisai.progression.ProgressionScope progression,
            com.mortisai.progression.ConversationProgressionStore progressionStore) {
        this(
                conversations,
                characters,
                messages,
                service,
                jdbc,
                builder,
                settings,
                memories,
                states,
                progression,
                progressionStore,
                null);
    }

    @org.springframework.beans.factory.annotation.Autowired
    public GenerationStore(
            ConversationRepository conversations,
            CharacterRepository characters,
            MessageRepository messages,
            MessageService service,
            JdbcTemplate jdbc,
            ConversationContextBuilder builder,
            LlmSettings settings,
            com.mortisai.memory.MemoryService memories,
            com.mortisai.characterstate.CharacterStateService states,
            com.mortisai.progression.ProgressionScope progression,
            com.mortisai.progression.ConversationProgressionStore progressionStore,
            com.mortisai.chatimage.ChatImageStore images) {
        this.images = images;
        this.progression = progression;
        this.progressionStore = progressionStore;
        this.conversations = conversations;
        this.characters = characters;
        this.messages = messages;
        this.service = service;
        this.jdbc = jdbc;
        this.builder = builder;
        this.settings = settings;
        this.memories = memories;
        this.states = states;
    }

    // Transactional itself: the self-call below bypasses the proxy of the overload it delegates to.
    @Transactional
    public Start begin(UUID conversationId, UUID requestId, String content) {
        return begin(conversationId, requestId, content, false);
    }

    /**
     * Starts or resumes a generation. A new confession is decided and recorded before the user message is saved; a
     * retry reuses the stored outcome whatever flag it sends, so the reply always portrays the same answer.
     */
    @Transactional
    public Start begin(UUID conversationId, UUID requestId, String content, boolean confession) {
        return begin(conversationId, requestId, content, confession, List.of());
    }

    private Map<UUID, List<com.mortisai.message.dto.MessageImage>> imagesOf(Collection<UUID> messageIds) {
        return images == null ? Map.of() : images.forMessages(messageIds);
    }

    /**
     * As above, with images uploaded to this conversation. A new message claims them in the same transaction; a retry
     * must name the images its message already has.
     */
    @Transactional
    public Start begin(UUID conversationId, UUID requestId, String content, boolean confession, List<UUID> imageIds) {
        if (content.isBlank() && imageIds.isEmpty()) throw new GenerationFailure("validation");
        if (!imageIds.isEmpty() && (images == null || confession)) throw new GenerationFailure("validation");
        var conversation = lockConversation(conversationId);
        CharacterState.ConfessionOutcome outcome = null;
        var previous = jdbc.queryForList("SELECT * FROM chat_generations WHERE request_id=?", requestId);
        MessageResponse user = null;
        if (!previous.isEmpty()) {
            var row = previous.getFirst();
            if (!conversationId.equals(row.get("conversation_id"))) throw new GenerationFailure("validation");
            var stored = messages.findById((UUID) row.get("user_message_id"))
                    .orElseThrow(() -> new GenerationFailure("stale"));
            if (!stored.getContent().equals(content)) throw new GenerationFailure("validation");
            var sent = imagesOf(List.of(stored.getId())).getOrDefault(stored.getId(), List.of());
            if (!sent.stream()
                    .map(com.mortisai.message.dto.MessageImage::id)
                    .toList()
                    .equals(imageIds)) throw new GenerationFailure("validation");
            user = MessageResponse.from(stored).withImages(sent);
            if ("completed".equals(row.get("status"))) {
                UUID assistant = (UUID) row.get("assistant_message_id");
                if (assistant == null) throw new GenerationFailure("stale");
                var saved = MessageResponse.from(
                        messages.findById(assistant).orElseThrow(() -> new GenerationFailure("stale")));
                return new Start(
                        user,
                        saved.present(
                                conversation.getCharacterId() != null || row.get("progression_character_id") != null,
                                true),
                        null,
                        null);
            }
            if ("running".equals(row.get("status"))) throw new GenerationFailure("busy");
            var latest = messages.findByConversationIdOrderByCreatedAtDescIdDesc(conversationId, PageRequest.of(0, 1));
            if (latest.isEmpty() || !latest.getFirst().getId().equals(user.id())) throw new GenerationFailure("stale");
        }
        if (jdbc.queryForObject(
                        "SELECT count(*) FROM chat_generations WHERE conversation_id=? AND status='running'",
                        Integer.class,
                        conversationId)
                > 0) throw new GenerationFailure("busy");
        if (user == null) {
            UUID owner = com.mortisai.security.CurrentUser.id();
            if (jdbc.queryForObject(
                    "SELECT EXISTS(" + RETIRED_KEY + ")", Boolean.class, requestId, owner, requestId, owner))
                throw new GenerationFailure("stale");
            var scope = progression.capture(conversation.getCharacterId(), com.mortisai.security.CurrentUser.id());
            if (confession) {
                if (conversation.getCharacterId() == null) throw new GenerationFailure("validation");
                try {
                    outcome = states.confess(conversation.getCharacterId(), requestId);
                } catch (IllegalStateException unavailable) {
                    throw new GenerationFailure("validation");
                }
            }
            user = service.create(conversationId, new MessageRequest(MessageRole.USER, content));
            messages.flush();
            if (!imageIds.isEmpty()) {
                try {
                    user = user.withImages(images.attach(conversationId, user.id(), imageIds));
                } catch (com.mortisai.common.exception.InvalidReferenceException unavailable) {
                    throw new GenerationFailure("validation");
                }
            }
            jdbc.update(
                    "INSERT INTO chat_generations(request_id,conversation_id,user_message_id,status,progression_character_id,progression_owner_id,progression_epoch,progression_revision,progression_policy,progression_enabled) VALUES (?,?,?,'running',?,?,?,?,?,?)",
                    requestId,
                    conversationId,
                    user.id(),
                    scope == null ? null : scope.character(),
                    scope == null ? null : scope.owner(),
                    scope == null ? null : scope.epoch(),
                    scope == null ? null : scope.revision(),
                    scope == null ? null : scope.policy(),
                    scope != null && scope.enabled());
        } else {
            jdbc.update("UPDATE chat_generations SET status='running' WHERE request_id=?", requestId);
            outcome = states.confession(requestId);
        }
        var recent = new ArrayList<>(messages.findByConversationIdOrderByCreatedAtDescIdDesc(
                conversationId, PageRequest.of(0, settings.historyLimit)));
        Collections.reverse(recent);
        var character = conversation.getCharacterId() == null
                ? null
                : characters
                        .findByIdAndOwnerId(conversation.getCharacterId(), com.mortisai.security.CurrentUser.id())
                        .orElse(null);
        if (character != null && !previous.isEmpty() && previous.getFirst().get("progression_character_id") == null)
            progression.recordDisabledRetryScope(requestId, character.getId(), com.mortisai.security.CurrentUser.id());
        var attached = imagesOf(recent.stream()
                .filter(m -> m.getRole() == MessageRole.USER)
                .map(Message::getId)
                .toList());
        var history = recent.stream()
                .map(m -> MessageResponse.from(m).withImages(attached.getOrDefault(m.getId(), List.of())))
                .toList();
        var context = character == null
                ? builder.build(null, history)
                : builder.build(
                        character,
                        history,
                        memories.context(character.getId()),
                        CharacterState.context(states.get(character.getId()), outcome));
        return new Start(user, null, context, character == null ? null : character.getId());
    }

    @Transactional
    public MessageResponse complete(UUID conversationId, UUID requestId, String content) {
        return complete(conversationId, requestId, content, null);
    }

    @Transactional
    public MessageResponse complete(
            UUID conversationId, UUID requestId, String content, ReplyPresentationStream stream) {
        var conversation = lockConversation(conversationId);
        var rows = jdbc.queryForList(
                "SELECT * FROM chat_generations WHERE request_id=? AND conversation_id=?", requestId, conversationId);
        if (rows.isEmpty() || !"running".equals(rows.getFirst().get("status")))
            throw new GenerationFailure("cancelled");
        var latest = messages.findByConversationIdOrderByCreatedAtDescIdDesc(conversationId, PageRequest.of(0, 1));
        if (latest.isEmpty()
                || !latest.getFirst().getId().equals(rows.getFirst().get("user_message_id")))
            throw new GenerationFailure("stale");
        var reply = stream == null ? CharacterResponseParser.parse(content) : stream.finish(content);
        boolean characterReply = conversation.getCharacterId() != null || (stream != null && stream.characterPrompt());
        // A character can be deleted while its provider call is in flight.
        if (characterReply) {
            if (!reply.hasVisibleContent()) throw new GenerationFailure("unexpected");
        } else {
            // A retry can run under a generic prompt after character deletion. The original
            // scope is then orphaned and cannot authorize work. Record the successful origin.
            if (rows.getFirst().get("progression_character_id") != null) {
                jdbc.update(
                        "UPDATE chat_generations SET progression_character_id=NULL,progression_owner_id=NULL,"
                                + "progression_epoch=NULL,progression_revision=NULL,progression_policy=NULL,progression_enabled=FALSE WHERE request_id=?",
                        requestId);
            }
        }
        var saved = service.createGeneratedAssistant(conversationId, content);
        messages.flush();
        jdbc.update(
                "UPDATE chat_generations SET status='completed',assistant_message_id=?,completed_sequence=nextval('completed_turn_sequence') WHERE request_id=?",
                saved.id(),
                requestId);
        var user = messages.findById((UUID) rows.getFirst().get("user_message_id"))
                .orElseThrow(() -> new GenerationFailure("stale"));
        progressionStore.enqueue(
                requestId,
                conversation.getCharacterId(),
                rows.getFirst(),
                saved.createdAt(),
                user.getContent(),
                characterReply ? reply.participationText() : content);
        return saved.withPresentation(ReplyPresentation.from(reply, characterReply));
    }
    /** Discover without a conversation lock, then lock character -> conversation and recheck the association. */
    private com.mortisai.conversation.Conversation lockConversation(UUID conversationId) {
        UUID owner = com.mortisai.security.CurrentUser.id();
        var scope = jdbc.queryForList(
                "SELECT character_id FROM conversations WHERE id=? AND owner_id=?", conversationId, owner);
        if (scope.isEmpty()) throw new ResourceNotFoundException("Conversation");
        UUID character = (UUID) scope.getFirst().get("character_id");
        if (character != null) com.mortisai.security.OwnerAccess.character(jdbc, character, true);
        var locked = conversations
                .findLockedByIdAndOwnerId(conversationId, owner)
                .orElseThrow(() -> new ResourceNotFoundException("Conversation"));
        if (!Objects.equals(character, locked.getCharacterId())) throw new GenerationFailure("stale");
        return locked;
    }

    @Transactional
    public void fail(UUID conversationId, UUID requestId, boolean cancelled) {
        jdbc.update(
                "UPDATE chat_generations SET status=? WHERE request_id=? AND conversation_id=? AND status='running'",
                cancelled ? "cancelled" : "failed",
                requestId,
                conversationId);
    }

    @Transactional
    public void recoverInterrupted() {
        jdbc.update("UPDATE chat_generations SET status='failed' WHERE status='running'");
    }
}
