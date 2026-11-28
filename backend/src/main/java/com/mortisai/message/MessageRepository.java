package com.mortisai.message;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface MessageRepository extends JpaRepository<Message, UUID> {
    List<Message> findByConversationIdOrderByCreatedAtDescIdDesc(
            UUID conversationId, org.springframework.data.domain.Pageable page);

    List<Message> findAllByConversationIdOrderByCreatedAtAscIdAsc(UUID conversationId);
}
