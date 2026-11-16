package com.mortisai.generation;

import com.mortisai.character.CharacterRepository;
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
    /** Preserve old owned receipt IDs; namespace new client keys across accounts. */
    public UUID key(UUID conversation,UUID clientKey) {
        if(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM chat_generations g JOIN conversations c ON c.id=g.conversation_id WHERE g.request_id=? AND c.id=? AND c.owner_id=?)",Boolean.class,clientKey,conversation,com.mortisai.security.CurrentUser.id()))return clientKey;
        try {
            byte[] hash=java.security.MessageDigest.getInstance("SHA-256").digest((com.mortisai.security.CurrentUser.id()+"\n"+clientKey).getBytes(java.nio.charset.StandardCharsets.UTF_8));
            var bytes=java.nio.ByteBuffer.wrap(hash);return new UUID(bytes.getLong(),bytes.getLong());
        }catch(java.security.NoSuchAlgorithmException e){throw new IllegalStateException("SHA-256 is required.");}
    }
    public record Start(MessageResponse user, MessageResponse assistant, ConversationContextBuilder.Context context,UUID characterId) {}
    private final ConversationRepository conversations;
    private final CharacterRepository characters;
    private final MessageRepository messages;
    private final MessageService service;
    private final JdbcTemplate jdbc;
    private final ConversationContextBuilder builder;
    private final LlmSettings settings;
    private final com.mortisai.memory.MemoryService memories;
    private final com.mortisai.characterstate.CharacterStateService states;
    public GenerationStore(ConversationRepository conversations, CharacterRepository characters, MessageRepository messages, MessageService service, JdbcTemplate jdbc, ConversationContextBuilder builder, LlmSettings settings, com.mortisai.memory.MemoryService memories,com.mortisai.characterstate.CharacterStateService states ) {
        this.conversations=conversations; this.characters=characters; this.messages=messages; this.service=service; this.jdbc=jdbc; this.builder=builder; this.settings=settings;this.memories=memories;this.states=states;
    }
    @Transactional public Start begin(UUID conversationId, UUID requestId, String content) {
        var conversation=conversations.findLockedByIdAndOwnerId(conversationId,com.mortisai.security.CurrentUser.id()).orElseThrow(() -> new ResourceNotFoundException("Conversation"));
        var previous=jdbc.queryForList("SELECT * FROM chat_generations WHERE request_id=?",requestId);
        MessageResponse user=null;
        if (!previous.isEmpty()) {
            var row=previous.getFirst();
            if (!conversationId.equals(row.get("conversation_id"))) throw new GenerationFailure("validation");
            var stored=messages.findById((UUID)row.get("user_message_id")).orElseThrow(() -> new GenerationFailure("stale"));
            if (!stored.getContent().equals(content)) throw new GenerationFailure("validation");
            user=MessageResponse.from(stored);
            if ("completed".equals(row.get("status"))) {
                UUID assistant=(UUID)row.get("assistant_message_id");
                if (assistant==null) throw new GenerationFailure("stale");
                return new Start(user,MessageResponse.from(messages.findById(assistant).orElseThrow(() -> new GenerationFailure("stale"))),null,null);
            }
            if ("running".equals(row.get("status"))) throw new GenerationFailure("busy");
            var latest=messages.findByConversationIdOrderByCreatedAtDescIdDesc(conversationId,PageRequest.of(0,1));
            if (latest.isEmpty() || !latest.getFirst().getId().equals(user.id())) throw new GenerationFailure("stale");
        }
        if (jdbc.queryForObject("SELECT count(*) FROM chat_generations WHERE conversation_id=? AND status='running'",Integer.class,conversationId)>0) throw new GenerationFailure("busy");
        if (user==null) {
            user=service.create(conversationId,new MessageRequest(MessageRole.USER,content));
            messages.flush();
            jdbc.update("INSERT INTO chat_generations(request_id,conversation_id,user_message_id,status) VALUES (?,?,?,'running')",requestId,conversationId,user.id());
        } else jdbc.update("UPDATE chat_generations SET status='running' WHERE request_id=?",requestId);
        var recent=new ArrayList<>(messages.findByConversationIdOrderByCreatedAtDescIdDesc(conversationId,PageRequest.of(0,settings.historyLimit)));
        Collections.reverse(recent);
        var character=conversation.getCharacterId()==null?null:characters.findByIdAndOwnerId(conversation.getCharacterId(),com.mortisai.security.CurrentUser.id()).orElse(null);
        var context=builder.build(character,recent.stream().map(MessageResponse::from).toList(),character==null?null:memories.context(character.getId()),character==null?null:com.mortisai.characterstate.CharacterState.context(states.get(character.getId())));
        return new Start(user,null,context,character==null?null:character.getId());
    }
    @Transactional public MessageResponse complete(UUID conversationId, UUID requestId, String content) {
        conversations.findLockedByIdAndOwnerId(conversationId,com.mortisai.security.CurrentUser.id()).orElseThrow(() -> new ResourceNotFoundException("Conversation"));
        var rows=jdbc.queryForList("SELECT * FROM chat_generations WHERE request_id=? AND conversation_id=?",requestId,conversationId);
        if (rows.isEmpty() || !"running".equals(rows.getFirst().get("status"))) throw new GenerationFailure("cancelled");
        var latest=messages.findByConversationIdOrderByCreatedAtDescIdDesc(conversationId,PageRequest.of(0,1));
        if (latest.isEmpty() || !latest.getFirst().getId().equals(rows.getFirst().get("user_message_id"))) throw new GenerationFailure("stale");
        var saved=service.create(conversationId,new MessageRequest(MessageRole.ASSISTANT,content));
        messages.flush();
        jdbc.update("UPDATE chat_generations SET status='completed',assistant_message_id=?,completed_sequence=nextval('completed_turn_sequence') WHERE request_id=?",saved.id(),requestId);
        return saved;
    }
    @Transactional public void fail(UUID conversationId,UUID requestId,boolean cancelled) {
        jdbc.update("UPDATE chat_generations SET status=? WHERE request_id=? AND conversation_id=? AND status='running'",cancelled?"cancelled":"failed",requestId,conversationId);
    }
    @Transactional public void recoverInterrupted() { jdbc.update("UPDATE chat_generations SET status='failed' WHERE status='running'"); }
}
