package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.common.exception.*;
import com.mortisai.gallery.*;
import com.mortisai.security.CurrentUser;
import java.io.ByteArrayInputStream;
import java.nio.file.*;
import java.util.*;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.*;
import org.springframework.util.LinkedMultiValueMap;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
@AutoConfigureTestRestTemplate
@org.springframework.context.annotation.Import(AuthTestConfiguration.class)
@TestPropertySource(properties = {"mortis.security.cookie-secure=false", "mortis.gallery.max-bytes=2000000"})
@TestExecutionListeners(
        listeners = AuthenticatedFixture.class,
        mergeMode = TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class GalleryIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    static final Path files = temporary();

    static Path temporary() {
        try {
            return Files.createTempDirectory("mortis-gallery-it-");
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry p) {
        p.add("spring.datasource.url", postgres::getJdbcUrl);
        p.add("spring.datasource.username", postgres::getUsername);
        p.add("spring.datasource.password", postgres::getPassword);
        p.add("mortis.gallery.directory", () -> files.toString());
    }

    @Autowired
    GalleryService gallery;

    @Autowired
    GalleryStore store;

    @Autowired
    GalleryCleanup cleanup;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    TestRestTemplate http;

    @BeforeEach
    void empty() {
        jdbc.update("DELETE FROM gallery_images");
    }

    GalleryImage upload() {
        return gallery.upload(new MockMultipartFile("file", "a.png", "image/png", ChatImageIT.png(1200, 1800)));
    }

    @Test
    void uploadIsLosslessAndServesAThumbnail() throws Exception {
        byte[] png = ChatImageIT.png(1200, 1800);
        var form = new LinkedMultiValueMap<String, Object>();
        form.add("file", new ByteArrayResource(png) {
            @Override
            public String getFilename() {
                return "art.png";
            }
        });
        var headers = new HttpHeaders();
        headers.setContentType(MediaType.MULTIPART_FORM_DATA);
        var saved = http.postForEntity("/api/v1/gallery", new HttpEntity<>(form, headers), GalleryImage.class);
        assertThat(saved.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        assertThat(saved.getBody().width()).isEqualTo(1200);
        assertThat(saved.getBody().height()).isEqualTo(1800);

        String url = "/api/v1/gallery/" + saved.getBody().id();
        var original = http.getForEntity(url, byte[].class);
        assertThat(original.getBody()).isEqualTo(png);
        assertThat(original.getHeaders().getContentType()).isEqualTo(MediaType.IMAGE_PNG);
        assertThat(original.getHeaders().getFirst("X-Content-Type-Options")).isEqualTo("nosniff");
        assertThat(original.getHeaders().getCacheControl()).contains("private");
        var thumbnail = http.getForEntity(url + "?variant=thumbnail", byte[].class);
        assertThat(thumbnail.getHeaders().getContentType()).isEqualTo(MediaType.IMAGE_JPEG);
        var small = ImageIO.read(new ByteArrayInputStream(thumbnail.getBody()));
        assertThat(List.of(small.getWidth(), small.getHeight())).containsExactly(480, 720);

        var conditional = new HttpHeaders();
        conditional.setIfNoneMatch(original.getHeaders().getETag());
        assertThat(http.exchange(url, HttpMethod.GET, new HttpEntity<>(conditional), byte[].class)
                        .getStatusCode())
                .isEqualTo(HttpStatus.NOT_MODIFIED);

        var bad = new MockMultipartFile("file", "x.svg", "image/svg+xml", "<svg xmlns='x'/>".getBytes());
        assertThatThrownBy(() -> gallery.upload(bad)).isInstanceOf(InvalidReferenceException.class);
    }

    @Test
    void deletingRemovesTheRowThenItsFiles() throws Exception {
        var image = upload();
        String key = jdbc.queryForObject("SELECT storage_key FROM gallery_images", String.class);
        assertThat(files.resolve(key + ".img")).exists();
        store.delete(image.id());
        assertThatThrownBy(() -> gallery.content(image.id(), false, null))
                .isInstanceOf(ResourceNotFoundException.class);
        cleanup.run();
        assertThat(files.resolve(key + ".img")).doesNotExist();
        assertThat(files.resolve(key + ".thumb")).doesNotExist();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM gallery_image_cleanup", Integer.class))
                .isZero();
        assertThatThrownBy(() -> store.delete(image.id())).isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void everyoneSeesEveryImageButOnlyItsUploaderOrAnAdministratorDeletesIt() {
        var image = upload();
        assertThat(image.canDelete()).isTrue();
        CurrentUser.runAs(new CurrentUser.Identity(UUID.randomUUID(), "MEMBER", 0, "other"), () -> {
            var page = store.page(null, null);
            assertThat(page.total()).isEqualTo(1);
            assertThat(page.items()).extracting(GalleryImage::id).containsExactly(image.id());
            assertThat(page.items().getFirst().canDelete()).isFalse();
            assertThat(gallery.content(image.id(), false, null).bytes()).isNotEmpty();
            assertThatThrownBy(() -> store.delete(image.id())).isInstanceOf(ResourceNotFoundException.class);
        });
        CurrentUser.runAs(new CurrentUser.Identity(UUID.randomUUID(), "ADMIN", 0, "other"), () -> {
            assertThat(store.page(null, null).items().getFirst().canDelete()).isTrue();
            store.delete(image.id());
        });
        assertThat(store.page(null, null).items()).isEmpty();
    }

    @Test
    void metadataStoredWhileTheGalleryWasPrivateIsNotServed() throws Exception {
        var image = upload();
        String key = jdbc.queryForObject("SELECT storage_key FROM gallery_images", String.class);
        byte[] clean = Files.readAllBytes(files.resolve(key + ".img"));
        // A text chunk directly after the 33 bytes of signature and IHDR.
        var old = java.nio.ByteBuffer.allocate(clean.length + 20)
                .put(clean, 0, 33)
                .putInt(8)
                .put("tEXtGPS\0Home".getBytes())
                .putInt(0)
                .put(clean, 33, clean.length - 33);
        Files.write(files.resolve(key + ".img"), old.array());
        jdbc.update("UPDATE gallery_images SET file_size=?", old.capacity());
        assertThat(gallery.content(image.id(), false, null).bytes()).isEqualTo(clean);
    }

    @Test
    void pagesAreStableAndResolveAFocusedImage() {
        // Identical timestamps make the id tie-breaker do the work.
        jdbc.update(
                "INSERT INTO gallery_images(id,owner_id,storage_key,content_type,thumbnail_type,file_size,thumbnail_size,width,height,created_at) SELECT gen_random_uuid(),?,gen_random_uuid()::text,'image/png','image/png',1,1,1,1,'2026-01-01T00:00:00Z' FROM generate_series(1,60)",
                CurrentUser.id());
        var first = store.page(null, null);
        assertThat(first.items()).hasSize(50);
        assertThat(first.total()).isEqualTo(60);
        var second = store.page(first.nextCursor(), null);
        assertThat(second.items()).hasSize(10).doesNotContainAnyElementsOf(first.items());
        assertThat(second.nextCursor()).isNull();
        var last = second.items().getLast();
        assertThat(store.page(null, last.id()).focused()).isEqualTo(last);
        assertThat(store.page(null, first.items().getFirst().id()).focused()).isNull();
        assertThatThrownBy(() -> store.page("nonsense", null)).isInstanceOf(InvalidReferenceException.class);
    }

    @Test
    void aFullGalleryRefusesUploadsWithoutLeavingFiles() {
        jdbc.update(
                "INSERT INTO gallery_images(id,owner_id,storage_key,content_type,thumbnail_type,file_size,thumbnail_size,width,height) VALUES (gen_random_uuid(),?,gen_random_uuid()::text,'image/png','image/png',1999999,1,1,1)",
                CurrentUser.id());
        assertThatThrownBy(this::upload).isInstanceOf(GalleryFull.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM gallery_images", Integer.class))
                .isEqualTo(1);
    }
}
