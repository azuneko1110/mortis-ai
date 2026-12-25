package com.mortisai.publication;

import com.mortisai.common.exception.InvalidReferenceException;
import com.mortisai.conversation.ConversationService;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.portrait.*;
import com.mortisai.security.CurrentUser;
import java.util.*;
import org.springframework.stereotype.Service;

@Service
public class PublicationService {
    private final PublicationStore store;
    private final PortraitService portraits;

    private final ConversationService conversations;

    public PublicationService(PublicationStore store, PortraitService portraits, ConversationService conversations) {
        this.conversations = conversations;
        this.store = store;
        this.portraits = portraits;
    }

    /** An independent character for the caller: settings, enabled lore and its own portrait files, no history. */
    public UUID copy(UUID source) {
        if (store.get(source).mine()) throw new InvalidReferenceException("This character is already yours.");
        UUID copy = UUID.randomUUID();
        // Guests come and go; one image is enough for a chat they may never return to.
        portraits.copyPublished(source, CurrentUser.identity().guest(), files -> store.insertCopy(source, copy, files));
        return copy;
    }

    /** Copies the character on the first call; later calls return to the latest conversation with that copy. */
    public PublicCharacters.Chat chat(UUID source, String title) {
        UUID character =
                store.get(source).mine() ? source : store.copyOf(source).orElseGet(() -> copy(source));
        UUID conversation = store.latestConversation(character)
                .orElseGet(() -> conversations
                        .create(new CreateConversationRequest(title, character))
                        .id());
        return new PublicCharacters.Chat(character, conversation);
    }
}
