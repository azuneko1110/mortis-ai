package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.chatarchive.ConversationExport;
import com.mortisai.chatimage.*;
import com.mortisai.common.exception.ResourceNotFoundException;
import com.mortisai.conversation.ConversationService;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.generation.GenerationFailure;
import com.mortisai.generation.GenerationStore;
import com.mortisai.message.MessageService;
import com.mortisai.message.dto.MessageImage;
import com.mortisai.security.CurrentUser;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.context.*;
import org.springframework.util.LinkedMultiValueMap;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
@AutoConfigureTestRestTemplate
@org.springframework.context.annotation.Import(AuthTestConfiguration.class)
@TestPropertySource(properties = "mortis.security.cookie-secure=false")
@TestExecutionListeners(
        listeners = AuthenticatedFixture.class,
        mergeMode = TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class ChatImageIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    static final Path files = temporary();

    static Path temporary() {
        try {
            return Files.createTempDirectory("mortis-chat-image-it-");
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry p) {
        p.add("spring.datasource.url", postgres::getJdbcUrl);
        p.add("spring.datasource.username", postgres::getUsername);
        p.add("spring.datasource.password", postgres::getPassword);
        p.add("mortis.chat-images.directory", () -> files.toString());
    }

    @Autowired
    ConversationService conversations;

    @Autowired
    ChatImageService images;

    @Autowired
    ChatImageCleanup cleanup;

    @Autowired
    GenerationStore generations;

    @Autowired
    MessageService messages;

    @Autowired
    ConversationExport export;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    TestRestTemplate http;

    UUID conversation() {
        return conversations
                .create(new CreateConversationRequest("Photos", null))
                .id();
    }

    static byte[] png(int width, int height) {
        try {
            var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
            var graphics = image.createGraphics();
            graphics.setColor(Color.PINK);
            graphics.fillRect(0, 0, width, height);
            graphics.dispose();
            var output = new ByteArrayOutputStream();
            ImageIO.write(image, "png", output);
            return output.toByteArray();
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    MessageImage upload(UUID conversation) {
        return images.upload(conversation, new MockMultipartFile("file", "cat.png", "image/png", png(900, 600)));
    }

    String key(UUID image) {
        return jdbc.queryForObject("SELECT storage_key FROM message_images WHERE id=?", String.class, image);
    }

    @Test
    void multipartUploadServesOriginalAndThumbnailWithSafeHeaders() {
        UUID conversation = conversation();
        var form = new LinkedMultiValueMap<String, Object>();
        form.add("file", new ByteArrayResource(png(900, 600)) {
            @Override
            public String getFilename() {
                return "photo.png";
            }
        });
        var headers = new HttpHeaders();
        headers.setContentType(MediaType.MULTIPART_FORM_DATA);
        String base = "/api/v1/conversations/" + conversation + "/images";
        var saved = http.postForEntity(base, new HttpEntity<>(form, headers), MessageImage.class);
        assertThat(saved.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        assertThat(saved.getBody().contentType()).isEqualTo("image/jpeg");
        assertThat(saved.getBody().width()).isEqualTo(900);

        var original = http.getForEntity(base + "/" + saved.getBody().id(), byte[].class);
        var thumbnail = http.getForEntity(base + "/" + saved.getBody().id() + "?variant=thumbnail", byte[].class);
        assertThat(original.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(original.getHeaders().getContentType()).isEqualTo(MediaType.IMAGE_JPEG);
        assertThat(original.getHeaders().getFirst("X-Content-Type-Options")).isEqualTo("nosniff");
        assertThat(original.getHeaders().getCacheControl()).contains("private");
        assertThat(thumbnail.getBody().length).isLessThan(original.getBody().length);
        assertThat(thumbnail.getHeaders().getETag())
                .isNotEqualTo(original.getHeaders().getETag());

        var conditional = new HttpHeaders();
        conditional.setIfNoneMatch(original.getHeaders().getETag());
        assertThat(http.exchange(
                                base + "/" + saved.getBody().id(),
                                HttpMethod.GET,
                                new HttpEntity<>(conditional),
                                byte[].class)
                        .getStatusCode())
                .isEqualTo(HttpStatus.NOT_MODIFIED);

        var rejected = new LinkedMultiValueMap<String, Object>();
        rejected.add("file", new ByteArrayResource("<svg/>".getBytes(StandardCharsets.UTF_8)) {
            @Override
            public String getFilename() {
                return "x.svg";
            }
        });
        assertThat(http.postForEntity(base, new HttpEntity<>(rejected, headers), String.class)
                        .getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    void anImageOnlyMessageClaimsItsUploadsAndRetriesMustNameTheSameImages() {
        UUID conversation = conversation();
        var first = upload(conversation);
        var second = upload(conversation);
        UUID request = UUID.randomUUID();
        var start = generations.begin(conversation, request, "", false, List.of(second.id(), first.id()));
        assertThat(start.user().content()).isEmpty();
        assertThat(start.user().images()).extracting(MessageImage::id).containsExactly(second.id(), first.id());
        // History text never repeats image bytes; the current turn names its images until they are attached.
        assertThat(start.context().input().getLast().content())
                .isEqualTo("[The user shared 2 images here; they are no longer shown.]");
        assertThat(images.forModel(conversation, start.user().id())).hasSize(2);

        assertThat(messages.list(conversation).getLast().images())
                .extracting(MessageImage::id)
                .containsExactly(second.id(), first.id());

        generations.fail(conversation, request, false);
        assertThatThrownBy(() -> generations.begin(conversation, request, "", false, List.of(first.id())))
                .isInstanceOfSatisfying(
                        GenerationFailure.class, e -> assertThat(e.code()).isEqualTo("validation"));
        var retried = generations.begin(conversation, request, "", false, List.of(second.id(), first.id()));
        assertThat(retried.user().id()).isEqualTo(start.user().id());

        // A sent image cannot be claimed again or removed as a pending upload.
        generations.fail(conversation, request, false);
        assertThatThrownBy(
                        () -> generations.begin(conversation, UUID.randomUUID(), "again", false, List.of(first.id())))
                .isInstanceOf(GenerationFailure.class);
        assertThatThrownBy(() -> images.delete(conversation, first.id())).isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void imagesAreScopedToTheirConversationAndOwner() {
        UUID mine = conversation(), other = conversation();
        var image = upload(other);
        assertThatThrownBy(() -> generations.begin(mine, UUID.randomUUID(), "hi", false, List.of(image.id())))
                .isInstanceOfSatisfying(
                        GenerationFailure.class, e -> assertThat(e.code()).isEqualTo("validation"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM messages WHERE conversation_id=?", Integer.class, mine))
                .isZero();
        assertThatThrownBy(() -> images.content(mine, image.id(), false, null))
                .isInstanceOf(ResourceNotFoundException.class);

        var original = SecurityContextHolder.getContext();
        try {
            var stranger = SecurityContextHolder.createEmptyContext();
            stranger.setAuthentication(
                    CurrentUser.authentication(new CurrentUser.Identity(UUID.randomUUID(), "USER", 0, "other")));
            SecurityContextHolder.setContext(stranger);
            assertThatThrownBy(() -> images.content(other, image.id(), false, null))
                    .isInstanceOf(ResourceNotFoundException.class);
            assertThatThrownBy(() -> upload(other)).isInstanceOf(ResourceNotFoundException.class);
        } finally {
            SecurityContextHolder.setContext(original);
        }
    }

    @Test
    void unsentUploadsExpireAndAreLimitedPerConversation() {
        UUID conversation = conversation();
        var stale = upload(conversation);
        String staleKey = key(stale.id());
        assertThat(files.resolve(staleKey + ".img")).exists();
        jdbc.update(
                "UPDATE message_images SET created_at=? WHERE id=?",
                Timestamp.from(
                        Instant.now().minus(ChatImageStore.PENDING_LIFETIME).minusSeconds(60)),
                stale.id());
        cleanup.run();
        assertThat(files.resolve(staleKey + ".img")).doesNotExist();
        assertThat(files.resolve(staleKey + ".thumb")).doesNotExist();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM message_images WHERE id=?", Integer.class, stale.id()))
                .isZero();

        var removed = upload(conversation);
        String removedKey = key(removed.id());
        images.delete(conversation, removed.id());
        assertThat(files.resolve(removedKey + ".img")).doesNotExist();

        for (int i = 0; i < ChatImageStore.MAX_PENDING; i++) upload(conversation);
        assertThatThrownBy(() -> upload(conversation))
                .isInstanceOf(com.mortisai.common.exception.InvalidReferenceException.class);
    }

    @Test
    void deletingAConversationRemovesItsFilesAndExportsListImageMetadata() throws Exception {
        UUID conversation = conversation();
        var image = upload(conversation);
        String key = key(image.id());
        UUID request = UUID.randomUUID();
        generations.begin(conversation, request, "Look at this", false, List.of(image.id()));
        generations.fail(conversation, request, false);

        try (var prepared = export.prepare(conversation, "json")) {
            var output = new ByteArrayOutputStream();
            prepared.transfer(output);
            String json = output.toString(StandardCharsets.UTF_8);
            assertThat(json).contains("\"images\":[{\"id\":\"" + image.id() + "\"");
            assertThat(json).contains("\"contentType\":\"image/jpeg\"");
        }
        try (var prepared = export.prepare(conversation, "markdown")) {
            var output = new ByteArrayOutputStream();
            prepared.transfer(output);
            assertThat(output.toString(StandardCharsets.UTF_8)).contains("Images: 1 (not included in this export)");
        }

        conversations.delete(conversation);
        assertThat(files.resolve(key + ".img")).doesNotExist();
        assertThat(files.resolve(key + ".thumb")).doesNotExist();
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM chat_image_cleanup WHERE storage_key=?", Integer.class, key))
                .isZero();
    }

    @Autowired
    ChatImageStore store;

    @Autowired
    com.mortisai.character.CharacterService characters;

    @Autowired
    com.mortisai.character.CompleteCharacterReset reset;

    @Autowired
    ChatImageCleanupListener listener;

    @Autowired
    org.springframework.transaction.PlatformTransactionManager transactions;

    @Test
    void completeResetRetiresOnlyTheRemovedConversationsAndHonorsRollback() {
        var character = characters
                .create(new com.mortisai.character.dto.CharacterRequest(
                        "Photo", "Quiet", "moon", "Reserved", "Chinese"))
                .id();
        var versions = new com.mortisai.characterstate.CharacterState.Versions(0L, 0L, 0L);
        var first = conversations
                .create(new CreateConversationRequest("First", character))
                .id();
        var second = conversations
                .create(new CreateConversationRequest("Second", character))
                .id();
        var sent = upload(first);
        var keys = List.of(key(sent.id()), key(upload(second).id()));
        var unrelated = key(upload(conversation()).id());
        var request = UUID.randomUUID();
        generations.begin(first, request, "photo", false, List.of(sent.id()));
        generations.fail(first, request, false);
        new org.springframework.transaction.support.TransactionTemplate(transactions).executeWithoutResult(tx -> {
            reset.reset(character, versions);
            tx.setRollbackOnly();
        });
        cleanup.run();
        for (var key : keys) assertThat(files.resolve(key + ".img")).exists();
        assertThat(reset.reset(character, versions)).containsExactlyInAnyOrder(first, second);
        for (var key : keys) {
            assertThat(files.resolve(key + ".img")).doesNotExist();
            assertThat(files.resolve(key + ".thumb")).doesNotExist();
        }
        assertThat(files.resolve(unrelated + ".img")).exists();
    }

    @Test
    void concurrentReservationsCannotOverfillThePendingLimit() {
        var id = conversation();
        for (int i = 1; i < ChatImageStore.MAX_PENDING; i++) upload(id);
        var a = UUID.randomUUID().toString();
        var b = UUID.randomUUID().toString();
        var image = new ChatImages.Encoded(png(1, 1), "image/png", 1, 1, null);
        store.reserve(id, a);
        store.reserve(id, b);
        store.insert(id, a, image);
        assertThatThrownBy(() -> store.insert(id, b, image))
                .isInstanceOf(com.mortisai.common.exception.InvalidReferenceException.class);
        store.failed(b);
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM message_images WHERE conversation_id=?", Integer.class, id))
                .isEqualTo(ChatImageStore.MAX_PENDING);
    }

    @Test
    void scheduledSweepDrainsMultipleBatchesWithoutAnotherUserAction() {
        var c = conversation();
        var stale = key(upload(c).id());
        jdbc.update("UPDATE message_images SET created_at=now()-interval '2 hours' WHERE conversation_id=?", c);
        jdbc.update(
                "INSERT INTO chat_image_cleanup SELECT gen_random_uuid()::text, now()-interval '1 hour' FROM generate_series(1,55)");
        listener.sweep();
        assertThat(files.resolve(stale + ".img")).doesNotExist();
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM chat_image_cleanup WHERE eligible_after<=now()", Integer.class))
                .isZero();
    }
}
