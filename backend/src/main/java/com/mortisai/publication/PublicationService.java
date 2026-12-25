package com.mortisai.publication;

import com.mortisai.common.exception.InvalidReferenceException;
import com.mortisai.portrait.*;
import java.util.*;
import org.springframework.stereotype.Service;

@Service
public class PublicationService {
    private final PublicationStore store;
    private final PortraitService portraits;

    public PublicationService(PublicationStore store, PortraitService portraits) {
        this.store = store;
        this.portraits = portraits;
    }

    /** An independent character for the caller: settings, enabled lore and its own portrait files, no history. */
    public UUID copy(UUID source) {
        if (store.get(source).mine()) throw new InvalidReferenceException("This character is already yours.");
        UUID copy = UUID.randomUUID();
        portraits.copyPublished(source, files -> store.insertCopy(source, copy, files));
        return copy;
    }
}
