package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.character.CharacterRepository;
import com.mortisai.conversation.Conversation;
import com.mortisai.conversation.ConversationRepository;
import com.mortisai.installation.InstallationCommand;
import com.mortisai.installation.InstallationService;
import com.mortisai.user.AppUserRepository;
import java.time.Instant;
import java.util.UUID;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
@org.springframework.context.annotation.Import(AuthTestConfiguration.class)
@org.springframework.test.context.TestPropertySource(properties = "mortis.security.cookie-secure=false")
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE)
class OwnedRepositoryIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry p) {
        p.add("spring.datasource.url", postgres::getJdbcUrl);
        p.add("spring.datasource.username", postgres::getUsername);
        p.add("spring.datasource.password", postgres::getPassword);
    }

    @Autowired
    DataSource dataSource;

    @Autowired
    CharacterRepository characters;

    @Autowired
    ConversationRepository conversations;

    @Autowired
    AppUserRepository users;

    @Autowired
    PlatformTransactionManager transactions;

    @Test
    void repositoriesPersistAndFilterOwnersAndLockOwnedConversations() {
        var installation = new InstallationService(dataSource);
        UUID admin =
                installation.bootstrap("Operator@Example.test", "Operator", "disposable-test-passphrase".toCharArray());
        installation.backfill();
        InstallationCommand.flyway(dataSource, "13").migrate();
        installation.validate(true);
        var at = Instant.now();
        var character =
                characters.saveAndFlush(new com.mortisai.character.Character(admin, "Fixture", "", "moon", "", "", at));
        var conversation = conversations.saveAndFlush(new Conversation(admin, "Fixture", character.getId(), at));
        UUID other = UUID.randomUUID();
        assertThat(users.findByNormalizedEmail("operator@example.test"))
                .get()
                .extracting(u -> u.getRole().name())
                .isEqualTo("ADMIN");
        assertThat(characters.findByIdAndOwnerId(character.getId(), admin)).isPresent();
        assertThat(characters.findByIdAndOwnerId(character.getId(), other)).isEmpty();
        assertThat(characters.existsByIdAndOwnerId(character.getId(), admin)).isTrue();
        assertThat(characters.findAllByOwnerIdOrderByCreatedAtDescIdDesc(admin)).hasSize(1);
        assertThat(characters.findAllByOwnerIdOrderByCreatedAtDescIdDesc(other)).isEmpty();
        assertThat(conversations.findByIdAndOwnerId(conversation.getId(), admin))
                .isPresent();
        assertThat(conversations.findAllByOwnerIdOrderByUpdatedAtDescIdDesc(other))
                .isEmpty();
        assertThat(conversations.findAllByOwnerIdOrderByUpdatedAtDescIdDesc(admin))
                .hasSize(1);
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            assertThat(conversations.findLockedByIdAndOwnerId(conversation.getId(), admin))
                    .isPresent();
            assertThat(conversations.findLockedByIdAndOwnerId(conversation.getId(), other))
                    .isEmpty();
        });
        assertThat(new JdbcTemplate(dataSource)
                        .queryForObject(
                                "SELECT owner_id FROM conversations WHERE id=?", UUID.class, conversation.getId()))
                .isEqualTo(admin);
    }
}
