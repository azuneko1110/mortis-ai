package com.mortisai.message;

import com.mortisai.common.exception.ResourceNotFoundException;
import com.mortisai.conversation.Conversation;
import com.mortisai.conversation.ConversationRepository;
import com.mortisai.message.dto.MessageRequest;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@org.junit.jupiter.api.extension.ExtendWith(com.mortisai.security.UnitIdentity.class)
class MessageServiceTest {
    private final MessageRepository repository = mock(MessageRepository.class);
    private final ConversationRepository conversations = mock(ConversationRepository.class);
    private final Instant at = Instant.parse("2026-11-13T12:00:00Z");
    private final MessageService service = new MessageService(repository, conversations, Clock.fixed(at, ZoneOffset.UTC));

    @ParameterizedTest
    @EnumSource(MessageRole.class)
    void createsEitherRoleAndUpdatesParentAtomically(MessageRole role) {
        var conversation = new Conversation("Chat", null, at.minusSeconds(1));
        when(conversations.findLockedByIdAndOwnerId(conversation.getId(),com.mortisai.security.UnitIdentity.OWNER)).thenReturn(Optional.of(conversation));
        when(repository.save(any(Message.class))).thenAnswer(invocation -> invocation.getArgument(0));
        var message = service.create(conversation.getId(), new MessageRequest(role, " Hello\n中文 "));
        assertThat(message.role()).isEqualTo(role);
        assertThat(message.content()).isEqualTo("Hello\n中文");
        assertThat(message.conversationId()).isEqualTo(conversation.getId());
        assertThat(message.createdAt()).isEqualTo(at);
        assertThat(conversation.getUpdatedAt()).isEqualTo(at);
    }

    @Test
    void repeatedMessagesHaveMonotonicTimesEvenUnderAnUnchangingClock() {
        var conversation = new Conversation("Chat", null, at);
        when(conversations.findLockedByIdAndOwnerId(conversation.getId(),com.mortisai.security.UnitIdentity.OWNER)).thenReturn(Optional.of(conversation));
        when(repository.save(any(Message.class))).thenAnswer(invocation -> invocation.getArgument(0));
        var first = service.create(conversation.getId(), new MessageRequest(MessageRole.USER, "First"));
        var second = service.create(conversation.getId(), new MessageRequest(MessageRole.ASSISTANT, "Second"));
        assertThat(second.createdAt()).isAfter(first.createdAt());
        assertThat(conversation.getUpdatedAt()).isEqualTo(second.createdAt());
    }

    @Test
    void generatedAssistantValidatesTheUntrimmedSourceAndUtf16Limit() {
        var conversation = new Conversation("Chat", null, at);
        var id = conversation.getId();
        String atLimit = " ".repeat(15_997) + "🌙\n";
        for (String invalid : new String[]{null, "", "\t\r\n\u2003", atLimit + " ", "x\uD83C", "\uDF19x"}) {
            assertThatIllegalArgumentException().isThrownBy(() -> service.createGeneratedAssistant(id, invalid));
        }
        verifyNoInteractions(repository, conversations);
        when(conversations.findLockedByIdAndOwnerId(id, com.mortisai.security.UnitIdentity.OWNER))
                .thenReturn(Optional.of(conversation));
        when(repository.save(any(Message.class))).thenAnswer(invocation -> invocation.getArgument(0));
        var saved = service.createGeneratedAssistant(id, atLimit);
        assertThat(saved.role()).isEqualTo(MessageRole.ASSISTANT);
        assertThat(saved.content()).isEqualTo(atLimit);
    }

    @Test
    void listValidatesParentAndUsesChronologicalRepositoryOrdering() {
        var id = UUID.randomUUID();
        var user = new Message(id, MessageRole.USER, "Hello", at);
        var reply = new Message(id, MessageRole.ASSISTANT, "Demo", at.plusSeconds(1));
        when(conversations.existsByIdAndOwnerId(id,com.mortisai.security.UnitIdentity.OWNER)).thenReturn(true);
        when(repository.findAllByConversationIdOrderByCreatedAtAscIdAsc(id)).thenReturn(List.of(user, reply));
        assertThat(service.list(id)).extracting(item -> item.role()).containsExactly(MessageRole.USER, MessageRole.ASSISTANT);
    }

    @Test
    void missingConversationCannotBeReadOrWritten() {
        var id = UUID.randomUUID();
        assertThatThrownBy(() -> service.list(id)).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> service.create(id, new MessageRequest(MessageRole.USER, "Hello"))).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> service.createGeneratedAssistant(id, " Hello ")).isInstanceOf(ResourceNotFoundException.class);
        verifyNoInteractions(repository);
    }
}
