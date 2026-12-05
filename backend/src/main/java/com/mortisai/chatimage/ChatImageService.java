package com.mortisai.chatimage;

import com.mortisai.common.exception.ResourceNotFoundException;
import com.mortisai.message.dto.MessageImage;
import java.util.*;
import org.slf4j.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

@Service
public class ChatImageService {
    private static final Logger log = LoggerFactory.getLogger(ChatImageService.class);
    private final ChatImageStore store;
    private final ChatImageStorage storage;
    private final ChatImages images;
    private final boolean enabled;

    public ChatImageService(
            ChatImageStore store,
            ChatImageStorage storage,
            ChatImages images,
            @Value("${mortis.chat-images.enabled:true}") boolean enabled) {
        this.store = store;
        this.storage = storage;
        this.images = images;
        this.enabled = enabled;
    }

    /** False when the configured model cannot read images; uploads and image messages are then refused. */
    public boolean enabled() {
        return enabled;
    }

    public MessageImage upload(UUID conversation, MultipartFile file) {
        if (!enabled) throw new ChatImagesDisabled();
        store.require(conversation, false);
        var encoded = images.normalize(file);
        String key = UUID.randomUUID().toString();
        store.reserve(conversation, key);
        try {
            storage.write(key, encoded.bytes(), false);
            if (encoded.thumbnail() != null) storage.write(key, encoded.thumbnail(), true);
            return store.insert(conversation, key, encoded);
        } catch (RuntimeException error) {
            try {
                store.failed(key);
            } catch (RuntimeException cleanup) {
                log.warn(
                        "Chat image upload cleanup remains reserved ({})",
                        cleanup.getClass().getSimpleName());
            }
            throw error;
        }
    }

    public void delete(UUID conversation, UUID id) {
        store.deletePending(conversation, id);
    }

    public record Content(String etag, String contentType, byte[] bytes) {}

    public Content content(UUID conversation, UUID id, boolean thumbnail, String match) {
        var row = store.find(conversation, id); // Includes the owner check before conditional responses.
        boolean small = thumbnail && row.thumbnailSize() != null;
        String etag = "\"" + row.image().id() + (small ? "-thumbnail" : "") + "\"";
        if (etag.equals(match)) return new Content(etag, row.image().contentType(), null);
        byte[] bytes = storage.read(row.storageKey(), small ? row.thumbnailSize() : row.fileSize(), small);
        if (bytes == null) throw new ResourceNotFoundException("Image");
        return new Content(etag, row.image().contentType(), bytes);
    }

    public record Stored(String contentType, byte[] bytes) {}

    /** Full-size bytes of a message's images, in sent order, for the model request. */
    public List<Stored> forModel(UUID conversation, UUID message) {
        var result = new ArrayList<Stored>();
        for (var row : store.rows(conversation, message)) {
            byte[] bytes = storage.read(row.storageKey(), row.fileSize(), false);
            if (bytes == null) throw new ResourceNotFoundException("Image");
            result.add(new Stored(row.image().contentType(), bytes));
        }
        return result;
    }
}
