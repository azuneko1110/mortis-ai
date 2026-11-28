package com.mortisai.portrait;

import jakarta.annotation.PreDestroy;
import java.io.*;
import java.nio.ByteBuffer;
import java.nio.file.*;
import java.nio.file.attribute.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** All object access stays anchored to a private open directory descriptor. */
@Component
public class PortraitStorage {
    private SecureDirectoryStream<Path> directory;
    private final String location;
    private boolean closed;

    public PortraitStorage(@Value("${mortis.portraits.directory:./.mortis-ai/portraits}") String location) {
        this.location = location;
    }

    private void open() {
        if (closed) throw new PortraitStorageException();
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
            throw new PortraitStorageException();
        }
    }

    private Path name(String key, String extension) {
        if (key == null || !key.matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"))
            throw new PortraitStorageException();
        return Path.of(key + extension);
    }

    private static Set<OpenOption> options(OpenOption... values) {
        return new HashSet<>(Arrays.asList(values));
    }

    public synchronized void write(String key, byte[] bytes) {
        writeObject(key, ".tmp", ".png", bytes);
    }

    public synchronized void writeAvatar(String key, byte[] bytes) {
        writeObject(key, ".avatar.tmp", ".avatar.png", bytes);
    }

    private void writeObject(String key, String tempSuffix, String suffix, byte[] bytes) {
        open();
        Path temporary = name(key, tempSuffix), target = name(key, suffix);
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
            throw new PortraitStorageException();
        }
    }

    public synchronized boolean exists(String key) {
        open();
        try {
            return directory
                    .getFileAttributeView(name(key, ".png"), BasicFileAttributeView.class, LinkOption.NOFOLLOW_LINKS)
                    .readAttributes()
                    .isRegularFile();
        } catch (NoSuchFileException missing) {
            return false;
        } catch (IOException error) {
            throw new PortraitStorageException();
        }
    }

    public synchronized int size(String key, boolean avatar) {
        open();
        var path = name(key, avatar ? ".avatar.png" : ".png");
        try {
            var attributes = directory
                    .getFileAttributeView(path, BasicFileAttributeView.class, LinkOption.NOFOLLOW_LINKS)
                    .readAttributes();
            // Even a worst-case 256-square RGBA PNG is comfortably under 512 KiB.
            int limit = avatar ? 512 * 1024 : Portraits.MAX_STORED;
            long size = attributes.size();
            if (!attributes.isRegularFile() || size < 1 || size > limit) throw new PortraitStorageException();
            return (int) size;
        } catch (NoSuchFileException missing) {
            return -1;
        } catch (IOException error) {
            throw new PortraitStorageException();
        }
    }

    public byte[] read(String key, int expectedSize) {
        return read(key, expectedSize, false);
    }

    public synchronized byte[] read(String key, int expectedSize, boolean avatar) {
        open();
        try (var channel = directory.newByteChannel(
                name(key, avatar ? ".avatar.png" : ".png"),
                options(StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS))) {
            if (channel.size() != expectedSize || expectedSize < 1 || expectedSize > Portraits.MAX_STORED)
                throw new IOException("Invalid stored size");
            var buffer = ByteBuffer.allocate(expectedSize);
            while (buffer.hasRemaining()) {
                if (channel.read(buffer) < 0) throw new EOFException();
            }
            return buffer.array();
        } catch (NoSuchFileException missing) {
            return null;
        } catch (IOException | RuntimeException error) {
            throw new PortraitStorageException();
        }
    }

    public synchronized void delete(String key) {
        open();
        try {
            for (String suffix : List.of(".tmp", ".avatar.tmp", ".avatar.png", ".png")) {
                try {
                    directory.deleteFile(name(key, suffix));
                } catch (NoSuchFileException ignored) {
                }
            }
        } catch (IOException | RuntimeException error) {
            throw new PortraitStorageException();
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
