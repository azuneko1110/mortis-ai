package com.mortisai.portrait;

import static com.mortisai.portrait.Portraits.*;

import com.mortisai.characterstate.CharacterStateService;
import com.mortisai.common.exception.ResourceNotFoundException;
import java.util.*;
import java.util.function.Consumer;
import org.slf4j.*;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

@Service
public class PortraitService {
    private static final Logger log = LoggerFactory.getLogger(PortraitService.class);
    private final PortraitStore store;
    private final PortraitStorage storage;
    private final PortraitImages images;
    private final CharacterStateService states;

    public PortraitService(
            PortraitStore store, PortraitStorage storage, PortraitImages images, CharacterStateService states) {
        this.store = store;
        this.storage = storage;
        this.images = images;
        this.states = states;
    }

    public View view(UUID character) {
        boolean enabled = store.enabled(character);
        var rows = store.list(character);
        String expression = "DEFAULT";
        if (enabled) {
            try {
                expression = states.get(character).emotion().mood().name();
            } catch (RuntimeException error) {
                log.warn(
                        "Portrait mood unavailable; using default ({})",
                        error.getClass().getSimpleName());
            }
        }
        String preferred = expression;
        String selected = rows.stream()
                .filter(row -> row.metadata().expression().equals(preferred))
                .filter(this::available)
                .map(row -> row.metadata().expression())
                .findFirst()
                .orElse(null);
        if (selected == null && !preferred.equals("DEFAULT"))
            selected = rows.stream()
                    .filter(row -> row.metadata().expression().equals("DEFAULT"))
                    .filter(this::available)
                    .map(row -> "DEFAULT")
                    .findFirst()
                    .orElse(null);
        return new View(enabled, rows.stream().map(ObjectRow::metadata).toList(), selected);
    }

    private boolean available(ObjectRow row) {
        try {
            return storage.exists(row.storageKey());
        } catch (PortraitStorageException error) {
            return false;
        }
    }

    public View settings(UUID character, Settings input) {
        store.settings(character, input);
        return view(character);
    }

    public Metadata upload(UUID character, String expression, MultipartFile file) {
        slot(expression);
        store.require(character, false);
        var image = images.validate(file);
        String key = UUID.randomUUID().toString();
        store.reserve(character, key);
        try {
            storage.write(key, image.bytes());
            if (image.avatar() != null) storage.writeAvatar(key, image.avatar());
            return store.replace(character, expression, key, filename(file.getOriginalFilename()), image);
        } catch (RuntimeException error) {
            abandon(key);
            throw error;
        }
    }

    static String filename(String filename) {
        if (filename == null) return "portrait";
        String value = filename.replace('\\', '/');
        value = value.substring(value.lastIndexOf('/') + 1).replaceAll("[\\p{Cntrl}]", "");
        if (value.isBlank()) value = "portrait";
        return value.substring(0, value.offsetByCodePoints(0, Math.min(value.codePointCount(0, value.length()), 120)));
    }

    public void delete(UUID character, String expression) {
        store.delete(character, slot(expression));
    }

    public record Content(String etag, byte[] bytes) {}

    public Content content(UUID character, String expression, boolean avatar, String match) {
        // Includes the owner check before conditional responses.
        return content(store.find(character, slot(expression)), avatar, match);
    }

    /** As {@link #content}, for anyone while the character is public. */
    public Content publishedContent(UUID character, String expression, boolean avatar, String match) {
        slot(expression);
        var row = store.listPublished(character).stream()
                .filter(item -> item.metadata().expression().equals(expression))
                .findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("Portrait"));
        return content(row, avatar, match);
    }

    /**
     * Writes each portrait of a public character under a new key, then hands the keys to {@code commit}. Its
     * transaction must claim them; when anything fails the new files are left to the cleanup.
     */
    public void copyPublished(UUID character, boolean defaultOnly, Consumer<Map<ObjectRow, String>> commit) {
        var files = new LinkedHashMap<ObjectRow, String>();
        try {
            for (var row : store.listPublished(character)) {
                if (defaultOnly && !row.metadata().expression().equals("DEFAULT")) continue;
                byte[] bytes = storage.read(row.storageKey(), row.metadata().fileSize());
                if (bytes == null) continue; // A missing file already shows as no portrait.
                String key = UUID.randomUUID().toString();
                store.reserveCopy(key);
                files.put(row, key);
                storage.write(key, bytes);
                int avatarSize = storage.size(row.storageKey(), true);
                byte[] avatar = avatarSize < 0 ? null : storage.read(row.storageKey(), avatarSize, true);
                if (avatar != null) storage.writeAvatar(key, avatar);
            }
            commit.accept(files);
        } catch (RuntimeException error) {
            files.values().forEach(this::abandon);
            throw error;
        }
    }

    private void abandon(String key) {
        try {
            store.failed(key);
        } catch (RuntimeException cleanup) {
            log.warn(
                    "Portrait upload cleanup remains reserved ({})",
                    cleanup.getClass().getSimpleName());
        }
    }

    private Content content(ObjectRow row, boolean avatar, String match) {
        String key = row.storageKey();
        int originalSize = storage.size(key, false);
        if (originalSize < 0) throw new ResourceNotFoundException("Portrait image");
        if (originalSize != row.metadata().fileSize()) throw new PortraitStorageException();
        int avatarSize = avatar ? storage.size(key, true) : -1;
        boolean thumbnail = avatarSize >= 0;
        String etag = "\"" + row.metadata().id() + (thumbnail ? "-avatar" : "") + "\"";
        if (etag.equals(match)) return new Content(etag, null);
        byte[] bytes = storage.read(key, thumbnail ? avatarSize : originalSize, thumbnail);
        if (bytes == null) throw new ResourceNotFoundException("Portrait image");
        return new Content(etag, bytes);
    }
}
