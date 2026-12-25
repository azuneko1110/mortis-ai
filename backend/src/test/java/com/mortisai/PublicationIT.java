package com.mortisai;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.mortisai.character.*;
import com.mortisai.character.dto.*;
import com.mortisai.common.exception.*;
import com.mortisai.lore.*;
import com.mortisai.portrait.*;
import com.mortisai.publication.*;
import com.mortisai.security.CurrentUser;
import java.nio.file.*;
import java.util.*;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.*;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
@AutoConfigureTestRestTemplate
@org.springframework.context.annotation.Import(AuthTestConfiguration.class)
@org.springframework.test.context.TestPropertySource(properties = "mortis.security.cookie-secure=false")
@org.springframework.test.context.TestExecutionListeners(
        listeners = AuthenticatedFixture.class,
        mergeMode = org.springframework.test.context.TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class PublicationIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    static final Path files = temporary();

    static Path temporary() {
        try {
            return Files.createTempDirectory("mortis-publication-it-");
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry p) {
        p.add("spring.datasource.url", postgres::getJdbcUrl);
        p.add("spring.datasource.username", postgres::getUsername);
        p.add("spring.datasource.password", postgres::getPassword);
        p.add("mortis.portraits.directory", () -> files.toString());
    }

    @Autowired
    CharacterService characters;

    @Autowired
    PortraitService portraits;

    @Autowired
    PortraitCleanup cleanup;

    @Autowired
    PublicationStore store;

    @Autowired
    PublicationService publications;

    @Autowired
    LoreService lore;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    TestRestTemplate http;

    @MockitoSpyBean
    PortraitStorage storage;

    CurrentUser.Identity member;

    @BeforeEach
    void member() {
        jdbc.update("DELETE FROM characters");
        jdbc.update("DELETE FROM app_users WHERE role='MEMBER'");
        member = new CurrentUser.Identity(UUID.randomUUID(), "MEMBER", 0, "member");
        jdbc.update(
                "INSERT INTO app_users(id,email,normalized_email,password_hash,display_name,role,status) SELECT ?,'friend@example.test','friend@example.test',password_hash,'Friend','MEMBER','ACTIVE' FROM app_users WHERE role='ADMIN'",
                member.id());
    }

    /** Runs as the member; the test itself is signed in as the administrator, "Operator". */
    <T> T asMember(Supplier<T> task) {
        var result = new ArrayList<T>();
        CurrentUser.runAs(member, () -> result.add(task.get()));
        return result.getFirst();
    }

    UUID character(String name) {
        return characters
                .create(new CharacterRequest(
                        name,
                        "Quiet",
                        "moon",
                        "Reserved",
                        "Be brief",
                        InitiativeLevel.HIGH,
                        ExpressionStyle.LIGHT_NOVEL,
                        ResponseLength.DETAILED,
                        true,
                        List.of(new ExampleDialogue("Hi", "Hello"))))
                .id();
    }

    Lore.Entry lore(UUID character, String name, boolean enabled) {
        return lore.create(
                character,
                new Lore.Input(
                        name,
                        "Text",
                        List.of("key"),
                        Lore.Category.EVENT,
                        Lore.Canon.HEADCANON,
                        Lore.Mode.KEYWORD,
                        70,
                        enabled,
                        null));
    }

    /** Large enough for a separate avatar file. */
    void portrait(UUID character, String expression) {
        portraits.upload(
                character,
                expression,
                new MockMultipartFile("file", "private-name.png", "image/png", ChatImageIT.png(600, 900)));
    }

    Set<Path> storedFiles() throws Exception {
        try (var stored = Files.list(files)) {
            return stored.collect(java.util.stream.Collectors.toSet());
        }
    }

    int status(HttpMethod method, String url) {
        return http.exchange(url, method, null, String.class).getStatusCode().value();
    }

    @Test
    void onlyPublishedCharactersAreVisibleAndOnlyTheOwnerControlsThem() {
        var id = character("Luna");
        assertThat(asMember(() -> store.page(null).items())).isEmpty();
        assertThatThrownBy(() -> asMember(() -> store.get(id))).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> asMember(() -> publications.copy(id))).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> asMember(() -> characters.publish(id))).isInstanceOf(ResourceNotFoundException.class);

        var updated = characters.get(id).updatedAt();
        var published = characters.publish(id);
        assertThat(published.publishedAt()).isNotNull();
        assertThat(published.updatedAt()).isEqualTo(updated);
        assertThat(characters.publish(id).publishedAt()).isEqualTo(published.publishedAt());

        var card = asMember(() -> store.page(null).items()).getFirst();
        assertThat(card.author()).isEqualTo("Operator");
        assertThat(card.mine()).isFalse();
        assertThat(store.page(null).items().getFirst().mine()).isTrue();
        // Visible is not editable, and the private routes stay closed.
        var edit = new CharacterRequest("Stolen", "", null, "", "");
        assertThatThrownBy(() -> asMember(() -> characters.get(id))).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> asMember(() -> characters.update(id, edit)))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> asMember(() -> characters.unpublish(id)))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> CurrentUser.runAs(member, () -> characters.delete(id)))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> asMember(() -> lore.list(id))).isInstanceOf(ResourceNotFoundException.class);

        characters.update(id, new CharacterRequest("Luna II", "", null, "", ""));
        assertThat(asMember(() -> store.get(id)).name()).isEqualTo("Luna II");
        characters.unpublish(id);
        assertThatThrownBy(() -> asMember(() -> store.get(id))).isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void thePublicViewLeaksNoPrivateFields() throws Exception {
        var id = character("Luna");
        portrait(id, "DEFAULT");
        lore(id, "Shown", true);
        lore(id, "Hidden draft", false);
        characters.publish(id);
        String json = http.getForObject("/api/v1/public-characters/" + id, String.class);
        assertThat(json).contains("Be brief", "Shown", "Operator", "Hello");
        assertThat(json.toLowerCase())
                .doesNotContain("hidden draft", "private-name", "example.test", "ownerid", "storagekey", "memor");
        assertThat(http.getForObject("/api/v1/public-characters", String.class).toLowerCase())
                .doesNotContain("be brief", "example.test", "ownerid");

        String image = "/api/v1/public-characters/" + id + "/portraits/DEFAULT";
        var response = http.getForEntity(image, byte[].class);
        assertThat(response.getHeaders().getContentType()).isEqualTo(MediaType.IMAGE_PNG);
        assertThat(response.getHeaders().getCacheControl()).contains("private", "no-cache");
        characters.unpublish(id);
        var conditional = new HttpHeaders();
        conditional.setIfNoneMatch(response.getHeaders().getETag());
        assertThat(http.exchange(image, HttpMethod.GET, new HttpEntity<>(conditional), String.class)
                        .getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void aCopyIsIndependentAndCannotBePublished() throws Exception {
        var source = character("Luna");
        portrait(source, "DEFAULT");
        portrait(source, "HAPPY");
        portraits.settings(source, new Portraits.Settings(true));
        lore(source, "Shown", true);
        lore(source, "Hidden draft", false);
        characters.publish(source);

        var copy = asMember(() -> publications.copy(source));
        var copied = asMember(() -> characters.get(copy));
        assertThat(copied)
                .usingRecursiveComparison()
                .ignoringFields("id", "createdAt", "updatedAt", "publishedAt", "copiedFromAuthor")
                .isEqualTo(characters.get(source));
        assertThat(copied.copiedFromAuthor()).isEqualTo("Operator");
        assertThat(copied.publishedAt()).isNull();
        var entries = asMember(() -> lore.list(copy));
        assertThat(entries).singleElement().satisfies(entry -> {
            assertThat(entry.name()).isEqualTo("Shown");
            assertThat(entry.keywords()).containsExactly("key");
            assertThat(entry.priority()).isEqualTo(70);
        });
        var view = asMember(() -> portraits.view(copy));
        assertThat(view.expressionVariantsEnabled()).isTrue();
        assertThat(view.portraits())
                .extracting(Portraits.Metadata::expression, Portraits.Metadata::originalFilename)
                .containsExactly(tuple("DEFAULT", "portrait.png"), tuple("HAPPY", "portrait.png"));
        assertThatThrownBy(() -> asMember(() -> characters.publish(copy)))
                .isInstanceOf(InvalidReferenceException.class);
        assertThatThrownBy(() -> publications.copy(source)).isInstanceOf(InvalidReferenceException.class);

        // Deleting the original, files included, leaves the copy whole.
        byte[] image = portraits.content(source, "HAPPY", false, null).bytes();
        characters.delete(source);
        while (cleanup.run().removed() > 0) {}
        assertThat(asMember(() -> portraits.content(copy, "HAPPY", false, null)).bytes())
                .isEqualTo(image);
        assertThat(asMember(() -> portraits.content(copy, "DEFAULT", true, null))
                        .etag())
                .endsWith("-avatar\"");
        assertThat(asMember(() -> characters.get(copy)).name()).isEqualTo("Luna");
    }

    @Test
    void aFailedCopyLeavesNothingBehind() throws Exception {
        var source = character("Luna");
        portrait(source, "DEFAULT");
        portrait(source, "HAPPY");
        characters.publish(source);
        var before = storedFiles();
        doCallRealMethod().doThrow(new PortraitStorageException()).when(storage).write(anyString(), any());
        assertThatThrownBy(() -> asMember(() -> publications.copy(source)))
                .isInstanceOf(PortraitStorageException.class);
        reset(storage);
        // The source disappears after its files were copied but before the copy is saved.
        doAnswer(call -> {
                    call.callRealMethod();
                    jdbc.update("UPDATE characters SET published_at=NULL WHERE id=?", source);
                    return null;
                })
                .when(storage)
                .writeAvatar(anyString(), any());
        assertThatThrownBy(() -> asMember(() -> publications.copy(source)))
                .isInstanceOf(ResourceNotFoundException.class);
        reset(storage);
        while (cleanup.run().removed() > 0) {}
        assertThat(jdbc.queryForObject("SELECT count(*) FROM characters", Integer.class))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM portrait_cleanup", Integer.class))
                .isZero();
        assertThat(storedFiles()).isEqualTo(before);
    }

    @Test
    void disablingTheAuthorHidesTheirCharacters() {
        var id = asMember(() -> character("Friend's"));
        asMember(() -> characters.publish(id));
        assertThat(store.page(null).items()).hasSize(1);
        jdbc.update("UPDATE app_users SET status='DISABLED' WHERE id=?", member.id());
        assertThat(store.page(null).items()).isEmpty();
        assertThatThrownBy(() -> store.get(id)).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> publications.copy(id)).isInstanceOf(ResourceNotFoundException.class);
        assertThat(portraits)
                .satisfies(service -> assertThatThrownBy(() -> service.publishedContent(id, "DEFAULT", false, null))
                        .isInstanceOf(ResourceNotFoundException.class));
    }

    @Test
    void anAdministratorCanOnlyTakeAPublicCharacterDown() {
        var id = asMember(() -> character("Friend's"));
        assertThat(status(HttpMethod.DELETE, "/api/admin/public-characters/" + id))
                .isEqualTo(404);
        asMember(() -> characters.publish(id));
        assertThat(status(HttpMethod.DELETE, "/api/v1/characters/" + id)).isEqualTo(404);
        assertThat(status(HttpMethod.DELETE, "/api/v1/characters/" + id + "/publication"))
                .isEqualTo(404);
        assertThat(status(HttpMethod.DELETE, "/api/admin/public-characters/" + id))
                .isEqualTo(204);
        assertThat(status(HttpMethod.GET, "/api/v1/public-characters/" + id)).isEqualTo(404);
        assertThat(asMember(() -> characters.get(id)).publishedAt()).isNull();
    }

    @Test
    void pagesAreStable() {
        jdbc.update(
                "INSERT INTO characters(id,owner_id,name,description,personality,system_prompt,created_at,updated_at,published_at) SELECT gen_random_uuid(),?,'Many','','','',now(),now(),'2026-01-01T00:00:00Z' FROM generate_series(1,30)",
                CurrentUser.id());
        var first = store.page(null);
        assertThat(first.items()).hasSize(24);
        var second = store.page(first.nextCursor());
        assertThat(second.items()).hasSize(6).doesNotContainAnyElementsOf(first.items());
        assertThat(second.nextCursor()).isNull();
        assertThatThrownBy(() -> store.page("nonsense")).isInstanceOf(InvalidReferenceException.class);
    }
}
