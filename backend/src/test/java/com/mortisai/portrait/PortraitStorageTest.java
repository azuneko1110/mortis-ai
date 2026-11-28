package com.mortisai.portrait;

import static org.assertj.core.api.Assertions.*;

import java.nio.file.*;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class PortraitStorageTest {
    @TempDir
    Path temporary;

    @Test
    void writesOpaqueObjectsAndHandlesMissingObjectsIdempotently() throws Exception {
        try (var ignored = new AutoStorage(temporary.resolve("objects"))) {
            var storage = ignored.storage;
            String key = UUID.randomUUID().toString();
            byte[] bytes = PortraitImagesTest.fixture("png");
            storage.write(key, bytes);
            assertThat(storage.read(key, bytes.length)).isEqualTo(bytes);
            assertThat(storage.exists(key)).isTrue();
            storage.delete(key);
            storage.delete(key);
            assertThat(storage.read(key, bytes.length)).isNull();
            assertThat(storage.exists(key)).isFalse();
            try (var files = Files.list(temporary.resolve("objects"))) {
                assertThat(files.toList()).isEmpty();
            }
        }
    }

    @Test
    void cleanupRemovesAvatarAndTemporarySidecarsWithTheOriginal() throws Exception {
        try (var holder = new AutoStorage(temporary)) {
            var storage = holder.storage;
            String key = UUID.randomUUID().toString();
            storage.write(key, new byte[] {1, 2, 3});
            storage.writeAvatar(key, new byte[] {4, 5});
            assertThat(storage.read(key, storage.size(key, true), true)).containsExactly(4, 5);
            Files.createFile(temporary.resolve(key + ".avatar.tmp"));
            storage.delete(key);
            try (var files = Files.list(temporary)) {
                assertThat(files.toList()).isEmpty();
            }
        }
    }

    @Test
    void rejectsTraversalAndLeafSymlinksWithoutReadingOrDeletingTheirTargets() throws Exception {
        Path root = temporary.resolve("objects");
        try (var holder = new AutoStorage(root)) {
            var storage = holder.storage;
            for (String key : new String[] {"../secret", "/etc/passwd", "abc", "..\\secret"})
                assertThatThrownBy(() -> storage.read(key, 1)).isInstanceOf(PortraitStorageException.class);
            Path secret = temporary.resolve("secret");
            Files.writeString(secret, "private");
            String key = UUID.randomUUID().toString();
            Files.createSymbolicLink(root.resolve(key + ".png"), secret);
            assertThat(storage.exists(key)).isFalse();
            assertThatThrownBy(() -> storage.read(key, 7)).isInstanceOf(PortraitStorageException.class);
            storage.delete(key);
            assertThat(Files.readString(secret)).isEqualTo("private");
        }
    }

    @Test
    void rejectsSymlinkRootAndKeepsDirectoryDescriptorAnchoredAfterRename() throws Exception {
        Path actual = temporary.resolve("actual");
        Files.createDirectory(actual);
        Path link = temporary.resolve("link");
        Files.createSymbolicLink(link, actual);
        assertThatThrownBy(() -> new PortraitStorage(link.toString())
                        .exists(UUID.randomUUID().toString()))
                .isInstanceOf(PortraitStorageException.class);
        Path root = temporary.resolve("root");
        try (var holder = new AutoStorage(root)) {
            Path moved = temporary.resolve("moved");
            Files.move(root, moved);
            Files.createSymbolicLink(root, actual);
            String key = UUID.randomUUID().toString();
            holder.storage.write(key, new byte[] {1});
            assertThat(Files.exists(moved.resolve(key + ".png"))).isTrue();
            assertThat(Files.exists(actual.resolve(key + ".png"))).isFalse();
        }
    }

    @Test
    void refusesToOverwriteExistingObject() throws Exception {
        try (var holder = new AutoStorage(temporary.resolve("objects"))) {
            String key = UUID.randomUUID().toString();
            holder.storage.write(key, new byte[] {1});
            assertThatThrownBy(() -> holder.storage.write(key, new byte[] {2}))
                    .isInstanceOf(PortraitStorageException.class);
            assertThat(holder.storage.read(key, 1)).containsExactly((byte) 1);
            holder.storage.delete(key);
        }
    }

    @Test
    void unavailableOptionalStorageIsLazyAndFailsOnlyOnAccess() throws Exception {
        Path file = temporary.resolve("not-a-directory");
        Files.writeString(file, "keep");
        var storage = new PortraitStorage(file.toString());
        assertThatThrownBy(() -> storage.exists(UUID.randomUUID().toString()))
                .isInstanceOf(PortraitStorageException.class);
        storage.close();
        assertThat(Files.readString(file)).isEqualTo("keep");
    }

    static class AutoStorage implements AutoCloseable {
        final PortraitStorage storage;

        AutoStorage(Path path) {
            storage = new PortraitStorage(path.toString());
            storage.exists(UUID.randomUUID().toString());
        }

        public void close() {
            storage.close();
        }
    }
}
