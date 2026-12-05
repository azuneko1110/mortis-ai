package com.mortisai.chatimage;

import jakarta.annotation.PreDestroy;
import java.io.*;
import java.nio.ByteBuffer;
import java.nio.file.*;
import java.nio.file.attribute.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Same discipline as portrait storage: every object access stays anchored to one private open directory. */
@Component
public class ChatImageStorage {
    private static final String IMAGE = ".img", THUMBNAIL = ".thumb";
    private SecureDirectoryStream<Path> directory;
    private final String location;
    private boolean closed;

    public ChatImageStorage(@Value("${mortis.chat-images.directory:./.mortis-ai/chat-images}") String location) {
        this.location = location;
    }

    private void open() {
        if (closed) throw new ChatImageStorageException();
        if (directory != null) return;
        try {
            Path configured = Path.of(location).toAbsolutePath().normalize();
            if (Files.isSymbolicLink(configured)) throw new IOException("Symlink root");
            Files.createDirectories(
                    configured, PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")));
            if (Files.isSymbolicLink(configured)) throw new IOException("Symlink root");
            var opened = Files.newDirectoryStream(configured.toRealPath());
            if (!(opened instanceof SecureDirectoryStream<Path> secure)) {
                opened.close();
                throw new IOException("Secure directory operations required");
            }
            directory = secure;
        } catch (IOException | RuntimeException error) {
            throw new ChatImageStorageException();
        }
    }

    private static Path name(String key, String extension) {
        if (key == null || !key.matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"))
            throw new ChatImageStorageException();
        return Path.of(key + extension);
    }

    private static Set<OpenOption> options(OpenOption... values) {
        return new HashSet<>(Arrays.asList(values));
    }

    public synchronized void write(String key, byte[] bytes, boolean thumbnail) {
        open();
        String suffix = thumbnail ? THUMBNAIL : IMAGE;
        Path temporary = name(key, suffix + ".tmp"), target = name(key, suffix);
        try {
            var permissions = PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------"));
            try (var channel = directory.newByteChannel(
                    temporary,
                    options(StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS),
                    permissions)) {
                var buffer = ByteBuffer.wrap(bytes);
                while (buffer.hasRemaining()) channel.write(buffer);
            }
            // Reserve a never-before-used target so rename replaces only our own empty file.
            try (var ignored = directory.newByteChannel(
                    target,
                    options(StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS),
                    permissions)) {}
            directory.move(temporary, directory, target);
        } catch (IOException | RuntimeException error) {
            throw new ChatImageStorageException();
        }
    }

    /** Reads exactly {@code expectedSize} bytes, or returns null when the object is missing. */
    public synchronized byte[] read(String key, int expectedSize, boolean thumbnail) {
        open();
        int limit = thumbnail ? ChatImages.MAX_THUMBNAIL : ChatImages.MAX_STORED;
        try (var channel = directory.newByteChannel(
                name(key, thumbnail ? THUMBNAIL : IMAGE),
                options(StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS))) {
            if (channel.size() != expectedSize || expectedSize < 1 || expectedSize > limit)
                throw new IOException("Invalid stored size");
            var buffer = ByteBuffer.allocate(expectedSize);
            while (buffer.hasRemaining()) {
                if (channel.read(buffer) < 0) throw new EOFException();
            }
            return buffer.array();
        } catch (NoSuchFileException missing) {
            return null;
        } catch (IOException | RuntimeException error) {
            throw new ChatImageStorageException();
        }
    }

    public synchronized void delete(String key) {
        open();
        try {
            for (String suffix : List.of(IMAGE + ".tmp", THUMBNAIL + ".tmp", THUMBNAIL, IMAGE)) {
                try {
                    directory.deleteFile(name(key, suffix));
                } catch (NoSuchFileException ignored) {
                }
            }
        } catch (IOException | RuntimeException error) {
            throw new ChatImageStorageException();
        }
    }

    @PreDestroy
    public synchronized void close() {
        closed = true;
        if (directory != null)
            try {
                directory.close();
            } catch (IOException ignored) {
            }
    }
}
