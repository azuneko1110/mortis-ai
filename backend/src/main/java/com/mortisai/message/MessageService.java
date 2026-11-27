package com.mortisai.message;

import com.mortisai.common.exception.ResourceNotFoundException;
import com.mortisai.conversation.ConversationRepository;
import com.mortisai.message.dto.MessageRequest;
import com.mortisai.message.dto.MessageResponse;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class MessageService {
    private final MessageRepository repository;
    private final ConversationRepository conversations;
    private final Clock clock;

    public MessageService(MessageRepository repository, ConversationRepository conversations, Clock clock) {
        this.repository = repository;
        this.conversations = conversations;
        this.clock = clock;
    }

    public List<MessageResponse> list(UUID conversationId) {
        if (!conversations.existsByIdAndOwnerId(conversationId,com.mortisai.security.CurrentUser.id())) throw new ResourceNotFoundException("Conversation");
        return repository.findAllByConversationIdOrderByCreatedAtAscIdAsc(conversationId).stream().map(MessageResponse::from).toList();
    }

    @Transactional
    public MessageResponse create(UUID conversationId, MessageRequest request) {
        return append(conversationId, request.role(), request.content());
    }

    /** Provider output is already authored. Its boundary whitespace is part of the transcript. */
    @Transactional
    public MessageResponse createGeneratedAssistant(UUID conversationId, String source) {
        // Check the complete string. JDBC would replace an unpaired surrogate when encoding it.
        if (source == null || source.length() > Message.MAX_CONTENT_LENGTH || source.isBlank()
                || !StandardCharsets.UTF_8.newEncoder().canEncode(source)) {
            throw new IllegalArgumentException("Invalid generated assistant content");
        }
        return append(conversationId, MessageRole.ASSISTANT, source);
    }

    private MessageResponse append(UUID conversationId, MessageRole role, String content) {
        var conversation = conversations.findLockedByIdAndOwnerId(conversationId,com.mortisai.security.CurrentUser.id())
                .orElseThrow(() -> new ResourceNotFoundException("Conversation"));
        var at = clock.instant().truncatedTo(ChronoUnit.MICROS);
        // A lock serializes appends and parent timestamp updates, including a
        // fixed/coarse clock. Use the same timestamp for the message and parent.
        conversation.recordMessage(at);
        var message = new Message(conversationId, role, content, conversation.getUpdatedAt());
        return MessageResponse.from(repository.save(message));
    }
}
