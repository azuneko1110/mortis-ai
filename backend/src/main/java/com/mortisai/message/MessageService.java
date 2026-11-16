package com.mortisai.message;

import com.mortisai.common.exception.ResourceNotFoundException;
import com.mortisai.conversation.ConversationRepository;
import com.mortisai.message.dto.MessageRequest;
import com.mortisai.message.dto.MessageResponse;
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
        var conversation = conversations.findLockedByIdAndOwnerId(conversationId,com.mortisai.security.CurrentUser.id())
                .orElseThrow(() -> new ResourceNotFoundException("Conversation"));
        var at = clock.instant().truncatedTo(ChronoUnit.MICROS);
        // A lock serializes appends and parent timestamp updates, including a
        // fixed/coarse clock. Use the same timestamp for the message and parent.
        conversation.recordMessage(at);
        var message = new Message(conversationId, request.role(), request.content(), conversation.getUpdatedAt());
        return MessageResponse.from(repository.save(message));
    }
}
