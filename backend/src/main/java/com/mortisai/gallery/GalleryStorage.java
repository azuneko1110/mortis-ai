package com.mortisai.gallery;

import com.mortisai.chatimage.ChatImageStorage;
import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Chat image file handling (private directory, no symlinks, atomic writes) over the gallery's own directory. */
@Component
public class GalleryStorage {
    private final ChatImageStorage files;

    public GalleryStorage(@Value("${mortis.gallery.directory:./.mortis-ai/gallery}") String location) {
        files = new ChatImageStorage(location);
    }

    public void write(String key, GalleryImages.Encoded image) {
        files.write(key, image.bytes(), false);
        files.write(key, image.thumbnail(), true);
    }

    public byte[] read(String key, int expectedSize, boolean thumbnail) {
        return files.read(key, expectedSize, thumbnail);
    }

    public void delete(String key) {
        files.delete(key);
    }

    @PreDestroy
    public void close() {
        files.close();
    }
}
