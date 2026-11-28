package com.mortisai.message;

import com.mortisai.chatarchive.MessageWindow;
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
    private final MessageWindow reads;

    public MessageService(
            MessageRepository repository, ConversationRepository conversations, Clock clock, MessageWindow reads) {
        this.repository = repository;
        this.conversations = conversations;
        this.clock = clock;
        this.reads = reads;
    }

    public List<MessageResponse> list(UUID conversationId) {
        return reads.list(conversationId);
    }

    @Transactional
    public MessageResponse create(UUID conversationId, MessageRequest request) {
        return append(conversationId, request.role(), request.content(), true);
    }

    /** Provider output is already authored. Its boundary whitespace is part of the transcript. */
    @Transactional
    public MessageResponse createGeneratedAssistant(UUID conversationId, String source) {
        // Check the complete string. JDBC would replace an unpaired surrogate when encoding it.
        if (source == null
                || source.length() > Message.MAX_CONTENT_LENGTH
                || source.isBlank()
                || !StandardCharsets.UTF_8.newEncoder().canEncode(source)) {
            throw new IllegalArgumentException("Invalid generated assistant content");
        }
        return append(conversationId, MessageRole.ASSISTANT, source, false);
    }

    private MessageResponse append(UUID conversationId, MessageRole role, String content, boolean manual) {
        var conversation = conversations
                .findLockedByIdAndOwnerId(conversationId, com.mortisai.security.CurrentUser.id())
                .orElseThrow(() -> new ResourceNotFoundException("Conversation"));
        var at = clock.instant().truncatedTo(ChronoUnit.MICROS);
        // A lock serializes appends and parent timestamp updates, including a
        // fixed/coarse clock. Use the same timestamp for the message and parent.
        conversation.recordMessage(at);
        var message = new Message(conversationId, role, content, conversation.getUpdatedAt());
        var saved = MessageResponse.from(repository.save(message));
        return manual ? saved.present(conversation.getCharacterId() != null, false) : saved;
    }
}
