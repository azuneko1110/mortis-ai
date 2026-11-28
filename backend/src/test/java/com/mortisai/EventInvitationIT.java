package com.mortisai;

import static com.mortisai.characterstate.CharacterState.*;
import static org.assertj.core.api.Assertions.*;

import com.mortisai.characterevent.*;
import com.mortisai.characterstate.*;
import com.mortisai.common.exception.ResourceNotFoundException;
import com.mortisai.conversation.*;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.generation.*;
import com.mortisai.progression.ConversationProgressionStore;
import com.mortisai.security.CurrentUser;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.*;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.context.*;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
@AutoConfigureTestRestTemplate
@Import({AuthTestConfiguration.class, ConversationProgressionIT.Beans.class})
@TestExecutionListeners(
        listeners = AuthenticatedFixture.class,
        mergeMode = TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            "mortis.security.cookie-secure=false",
            "mortis.progression.worker.enabled=false",
            "mortis.events.invitations.worker.enabled=false",
            "mortis.events.first-practice.enabled=true"
        })
class EventInvitationIT {
    static final UUID CHARACTER = UUID.randomUUID();
    static final String TEXT = "I would like to practise guitar with you and listen to the rhythm today.";

    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @DynamicPropertySource
    static void config(DynamicPropertyRegistry p) {
        p.add("spring.datasource.url", postgres::getJdbcUrl);
        p.add("spring.datasource.username", postgres::getUsername);
        p.add("spring.datasource.password", postgres::getPassword);
        p.add("mortis.events.first-practice.character-id", CHARACTER::toString);
    }

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    CharacterStateService states;

    @Autowired
    ConversationService conversations;

    @Autowired
    GenerationStore generations;

    @Autowired
    EventInvitationService invitations;

    @Autowired
    CharacterEventGameplayService gameplay;

    @Autowired
    ConversationProgressionStore progression;

    @Autowired
    ConversationProgressionIT.Time clock;

    @Autowired
    ConversationProgressionIT.Calls calls;

    @Autowired
    org.springframework.boot.resttestclient.TestRestTemplate http;

    @org.springframework.boot.test.web.server.LocalServerPort
    int port;

    int expectedCalls;

    @BeforeEach
    void seed() {
        jdbc.execute("TRUNCATE characters,conversations,messages CASCADE");
        clock.reset();
        calls.calls.set(0);
        calls.allowGeneration = false;
        expectedCalls = 0;
        jdbc.update(
                "INSERT INTO characters(id,owner_id,name,description,personality,system_prompt,created_at,updated_at) VALUES (?,?,'Pilot','','Enjoys patient practice','Speak thoughtfully',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                CHARACTER,
                CurrentUser.id());
    }

    @AfterEach
    void noPaidCalls() {
        assertThat(calls.calls.get()).isEqualTo(expectedCalls);
    }

    Input input(boolean enabled, Mode mode, int f, int t, boolean basic) {
        var s = states.get(CHARACTER);
        return new Input(
                f,
                t,
                s.relationship().stage(),
                s.emotion().mood(),
                s.emotion().intensity(),
                mode,
                s.relationship().version(),
                s.emotion().version(),
                s.settings().version(),
                basic,
                enabled);
    }

    void consent(boolean enabled) {
        states.update(CHARACTER, input(enabled, Mode.MANUAL, 10, 5, false));
    }

    UUID conversation() {
        return conversations
                .create(new CreateConversationRequest("Invitation fixture", CHARACTER))
                .id();
    }

    UUID turn(String text) {
        UUID conv = conversation(), id = generations.key(conv, UUID.randomUUID());
        generations.begin(conv, id, text);
        generations.complete(conv, id, ConversationProgressionIT.ASSISTANT);
        return id;
    }

    void drain() {
        for (int i = 0; i < 32; i++) if (!invitations.processNext()) return;
        throw new AssertionError("Unbounded invitation processing");
    }

    EventInvitationService.Offer offer() {
        consent(true);
        turn(TEXT);
        drain();
        var offer = invitations.pending(CHARACTER);
        assertThat(offer).isNotNull();
        return offer;
    }

    void reset() {
        var s = states.get(CHARACTER);
        states.reset(
                CHARACTER,
                new Versions(
                        s.relationship().version(),
                        s.emotion().version(),
                        s.settings().version()));
    }

    String path() {
        return "/api/v1/characters/" + CHARACTER + "/events/invitations";
    }

    @Test
    void defaultDisabledAndOwnerVersionedSaveEstablishesConsent() {
        assertThat(states.get(CHARACTER).settings().naturalEventInvitationsEnabled())
                .isFalse();
        turn(TEXT);
        drain();
        assertThat(invitations.pending(CHARACTER)).isNull();
        var old = input(true, Mode.MANUAL, 10, 5, false);
        assertThat(http.exchange(
                                "/api/v1/characters/" + CHARACTER + "/state",
                                org.springframework.http.HttpMethod.PUT,
                                new org.springframework.http.HttpEntity<>(old),
                                View.class)
                        .getBody()
                        .settings()
                        .naturalEventInvitationsEnabled())
                .isTrue();
        assertThat(http.exchange(
                                "/api/v1/characters/" + CHARACTER + "/state",
                                org.springframework.http.HttpMethod.PUT,
                                new org.springframework.http.HttpEntity<>(old),
                                String.class)
                        .getStatusCode()
                        .value())
                .isEqualTo(409);
        var before = states.get(CHARACTER);
        states.update(
                CHARACTER,
                new Input(
                        10,
                        10,
                        Stage.STRANGER,
                        Mood.NEUTRAL,
                        0,
                        Mode.MANUAL,
                        before.relationship().version(),
                        before.emotion().version(),
                        before.settings().version()));
        assertThat(states.get(CHARACTER).settings().naturalEventInvitationsEnabled())
                .isTrue();
    }

    @ParameterizedTest
    @EnumSource(Mode.class)
    void allModesRequireSeparateConsentAndNeverAuthorizePaidCalls(Mode mode) {
        states.update(CHARACTER, input(true, mode, 10, 10, false));
        turn(TEXT);
        drain();
        assertThat(invitations.pending(CHARACTER)).isNotNull();
        assertThat(states.get(CHARACTER).settings().mode()).isEqualTo(mode);
    }

    @Test
    void lockedIrrelevantFailedCancelledAndManuallyInsertedTurnsCannotInvite() {
        states.update(CHARACTER, input(true, Mode.MANUAL, 9, 9, false));
        turn(TEXT);
        drain();
        assertThat(invitations.pending(CHARACTER)).isNull();
        consent(true);
        turn("We enjoy a peaceful walk beside the river.");
        drain();
        assertThat(invitations.pending(CHARACTER)).isNull();
        for (boolean cancelled : List.of(false, true)) {
            UUID conv = conversation(), id = generations.key(conv, UUID.randomUUID());
            generations.begin(conv, id, TEXT);
            generations.fail(conv, id, cancelled);
            drain();
            assertThat(invitations.pending(CHARACTER)).isNull();
        }
        UUID manualConversation = conversation();
        for (String role : List.of("USER", "ASSISTANT"))
            jdbc.update(
                    "INSERT INTO messages(id,conversation_id,role,content,created_at) VALUES (?,?,?,?,?)",
                    UUID.randomUUID(),
                    manualConversation,
                    role,
                    TEXT,
                    java.sql.Timestamp.from(clock.instant()));
        drain();
        assertThat(invitations.pending(CHARACTER)).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_event_invitations", Integer.class))
                .isZero();
    }

    @Test
    void olderMatchingContextCannotBeatTheLatestCompletedIrrelevantTurn() {
        consent(true);
        turn(TEXT);
        turn("We discuss painting and colours instead.");
        drain();
        assertThat(invitations.pending(CHARACTER)).isNull();
    }

    @Test
    void enablingDuringGenerationAndDisableReenableCannotBackfillContext() {
        UUID conv = conversation(), id = generations.key(conv, UUID.randomUUID());
        generations.begin(conv, id, TEXT);
        consent(true);
        generations.complete(conv, id, ConversationProgressionIT.ASSISTANT);
        drain();
        assertThat(invitations.pending(CHARACTER)).isNull();
        turn(TEXT);
        consent(false);
        consent(true);
        drain();
        assertThat(invitations.pending(CHARACTER)).isNull();
    }

    @Test
    void authoritativeBasicProcessingCanUnlockButCreditIsNotRequired() {
        states.update(CHARACTER, input(true, Mode.MANUAL, 9, 5, true));
        turn(TEXT);
        assertThat(invitations.processNext()).isFalse();
        var work = progression.claimNext();
        assertThat(work).isNotNull();
        assertThat(progression.process(work)).isTrue();
        drain();
        assertThat(invitations.pending(CHARACTER)).isNotNull();
        assertThat(states.get(CHARACTER).relationship().familiarity()).isEqualTo(10);
    }

    @Test
    void duplicateCompletionsAndAnotherConversationCannotCreateAnotherOffer() {
        var offer = offer();
        turn(TEXT);
        drain();
        assertThat(invitations.pending(CHARACTER).id()).isEqualTo(offer.id());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_event_invitations", Integer.class))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject(
                        "SELECT matches::text FROM character_event_invitation_turns ORDER BY completed_sequence DESC LIMIT 1",
                        String.class))
                .doesNotContain(TEXT, ConversationProgressionIT.ASSISTANT);
    }

    @Test
    void dismissalIsDurableIdempotentAndChangesNeitherRelationshipNorEligibility() {
        var offer = offer();
        var before = states.get(CHARACTER);
        var dismissed = invitations.dismiss(CHARACTER, offer.id());
        assertThat(dismissed.status()).isEqualTo(EventInvitationService.Status.DISMISSED);
        assertThat(invitations.dismiss(CHARACTER, offer.id())).isEqualTo(dismissed);
        assertThat(invitations.pending(CHARACTER)).isNull();
        assertThat(states.get(CHARACTER)).isEqualTo(before);
        assertThat(gameplay.get(CHARACTER, offer.eventId()).event().status())
                .isEqualTo(CharacterEvent.Status.AVAILABLE);
        turn(TEXT);
        drain();
        assertThat(invitations.pending(CHARACTER)).isNull();
        clock.advance(Duration.ofHours(25));
        turn(TEXT);
        drain();
        assertThat(invitations.pending(CHARACTER).id()).isNotEqualTo(offer.id());
    }

    @Test
    void dismissalCooldownExtendsFromDeclineRatherThanOnlyOfferTime() {
        var offer = offer();
        clock.advance(Duration.ofHours(23));
        invitations.dismiss(CHARACTER, offer.id());
        clock.advance(Duration.ofHours(2));
        turn(TEXT);
        drain();
        assertThat(invitations.pending(CHARACTER)).isNull();
        clock.advance(Duration.ofHours(23));
        turn(TEXT);
        drain();
        assertThat(invitations.pending(CHARACTER)).isNotNull();
    }

    @Test
    void expiryAndDisableDoNotConsumeAnAvailableEvent() {
        var offer = offer();
        clock.advance(Duration.ofHours(24));
        assertThat(invitations.pending(CHARACTER)).isNull();
        assertThatThrownBy(() -> invitations.accept(CHARACTER, offer.id())).isInstanceOf(EventProblem.class);
        assertThat(gameplay.get(CHARACTER, offer.eventId()).event().status())
                .isEqualTo(CharacterEvent.Status.AVAILABLE);
        turn(TEXT);
        drain();
        assertThat(invitations.pending(CHARACTER)).isNotNull();
        consent(false);
        assertThat(invitations.pending(CHARACTER)).isNull();
        assertThat(states.get(CHARACTER).relationship().familiarity()).isEqualTo(10);
    }

    @Test
    void acceptUsesOneServerAttemptAndReconcilesAfterCompletion() throws Exception {
        var offer = offer();
        EventGameplay.Detail a, b;
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var one = pool.submit(CurrentUser.callable(() -> invitations.accept(CHARACTER, offer.id())));
            var two = pool.submit(CurrentUser.callable(() -> invitations.accept(CHARACTER, offer.id())));
            a = one.get(10, TimeUnit.SECONDS);
            b = two.get(10, TimeUnit.SECONDS);
        }
        assertThat(a).isEqualTo(b);
        assertThat(a.event().attemptId()).isEqualTo(offer.attemptId());
        assertThat(a.event().definitionVersion()).isEqualTo(4);
        assertThat(invitations.pending(CHARACTER)).isNull();
        var receipt = gameplay.choose(
                CHARACTER,
                offer.eventId(),
                new EventGameplay.ChoiceRequest(4, offer.epoch(), offer.attemptId(), "keep-time"));
        assertThat(invitations.accept(CHARACTER, offer.id()).resolution()).isEqualTo(receipt);
        assertThat(states.get(CHARACTER).relationship().stage()).isEqualTo(Stage.ACQUAINTANCE);
    }

    @Test
    void manualStartsAndOtherActiveEventsBlockIncompatibleInvitations() {
        var offer = offer();
        gameplay.start(CHARACTER, offer.eventId(), new EventGameplay.StartRequest(4, 0L, UUID.randomUUID()));
        assertThat(invitations.pending(CHARACTER)).isNull();
        assertThatThrownBy(() -> invitations.accept(CHARACTER, offer.id())).isInstanceOf(EventProblem.class);
        turn(TEXT);
        drain();
        assertThat(invitations.pending(CHARACTER)).isNull();
    }

    @Test
    void conversationDeletionRetainsOffersAndResetFencesOldAcceptance() {
        var offer = offer();
        UUID conv = jdbc.queryForObject("SELECT id FROM conversations LIMIT 1", UUID.class);
        conversations.delete(conv);
        assertThat(invitations.pending(CHARACTER).id()).isEqualTo(offer.id());
        reset();
        assertThat(states.get(CHARACTER).settings().naturalEventInvitationsEnabled())
                .isFalse();
        assertThatThrownBy(() -> invitations.accept(CHARACTER, offer.id())).isInstanceOf(EventProblem.class);
        consent(true);
        turn(TEXT);
        drain();
        assertThat(invitations.pending(CHARACTER)).isNull();
        clock.advance(Duration.ofHours(25));
        turn(TEXT);
        drain();
        var renewed = invitations.pending(CHARACTER);
        assertThat(renewed.epoch()).isEqualTo(1);
        assertThat(renewed.id()).isNotEqualTo(offer.id());
    }

    @Test
    void originalCompletionReceiptAndReplayedGenerationCannotDuplicateAnInvitation() {
        consent(true);
        UUID conv = conversation(), id = generations.key(conv, UUID.randomUUID());
        generations.begin(conv, id, TEXT);
        var assistant = generations.complete(conv, id, ConversationProgressionIT.ASSISTANT);
        long sequence = jdbc.queryForObject(
                "SELECT completed_sequence FROM chat_generations WHERE request_id=?", Long.class, id);
        invitations.completed(CHARACTER, CurrentUser.id(), id, sequence, assistant.createdAt(), TEXT);
        assertThat(generations.begin(conv, id, TEXT).assistant()).isEqualTo(assistant);
        drain();
        var offered = invitations.pending(CHARACTER);
        invitations.completed(CHARACTER, CurrentUser.id(), id, sequence, assistant.createdAt(), TEXT);
        drain();
        assertThat(invitations.pending(CHARACTER)).isEqualTo(offered);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_event_invitations", Integer.class))
                .isEqualTo(1);
    }

    @Test
    void archivedV2AttemptResumesWithoutInvitationAndCharacterDeletionCleansDerivedRows() {
        states.update(CHARACTER, input(true, Mode.MANUAL, 10, 10, false));
        UUID attempt = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO character_event_progress(character_id,event_id,definition_version,epoch,attempt_id,status,started_at) VALUES (?,?,2,0,?,'IN_PROGRESS',?)",
                CHARACTER,
                FirstPracticeCharacterEvent.ID,
                attempt,
                java.sql.Timestamp.from(clock.instant()));
        turn(TEXT);
        drain();
        assertThat(invitations.pending(CHARACTER)).isNull();
        var detail = gameplay.get(CHARACTER, FirstPracticeCharacterEvent.ID);
        assertThat(detail.event().definitionVersion()).isEqualTo(2);
        assertThat(detail.event().attemptId()).isEqualTo(attempt);
        gameplay.choose(
                CHARACTER,
                FirstPracticeCharacterEvent.ID,
                new EventGameplay.ChoiceRequest(2, 0L, attempt, "keep-time"));
        assertThat(gameplay.get(CHARACTER, FirstPracticeCharacterEvent.ID)
                        .resolution()
                        .definitionVersion())
                .isEqualTo(2);
        jdbc.update("DELETE FROM characters WHERE id=?", CHARACTER);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_event_invitation_turns", Integer.class))
                .isZero();
    }

    @Test
    void runningTurnAndNewIrrelevantCompletionPreventStaleAcceptance() {
        var offered = offer();
        UUID conv = conversation(), id = generations.key(conv, UUID.randomUUID());
        generations.begin(conv, id, "Let us discuss painting instead of music today.");
        assertThatThrownBy(() -> invitations.accept(CHARACTER, offered.id())).isInstanceOf(EventProblem.class);
        generations.complete(conv, id, ConversationProgressionIT.ASSISTANT);
        assertThat(invitations.pending(CHARACTER)).isNull();
        assertThatThrownBy(() -> invitations.accept(CHARACTER, offered.id())).isInstanceOf(EventProblem.class);
    }

    @Test
    void authenticatedHttpAcceptAndDismissUseOnlyPersistedIdentity() {
        var offered = offer();
        var detail = http.postForEntity(path() + "/" + offered.id() + "/accept", Map.of(), EventGameplay.Detail.class);
        assertThat(detail.getStatusCode().value()).isEqualTo(200);
        assertThat(detail.getBody().event().attemptId()).isEqualTo(offered.attemptId());
        assertThat(http.postForEntity(path() + "/" + offered.id() + "/accept", Map.of(), EventGameplay.Detail.class)
                        .getBody())
                .isEqualTo(detail.getBody());
        assertThat(http.postForEntity(path() + "/" + offered.id() + "/dismiss", Map.of(), String.class)
                        .getStatusCode()
                        .value())
                .isEqualTo(409);
    }

    @Test
    void ownerCsrfAndForgedFieldsAreRejected() throws Exception {
        var offer = offer();
        try (var client = java.net.http.HttpClient.newHttpClient()) {
            var request = java.net.http.HttpRequest.newBuilder(
                            java.net.URI.create("http://localhost:" + port + path() + "/" + offer.id() + "/accept"))
                    .header("Cookie", AuthenticatedFixture.cookie())
                    .header("Content-Type", "application/json")
                    .POST(java.net.http.HttpRequest.BodyPublishers.ofString("{}"))
                    .build();
            assertThat(client.send(request, java.net.http.HttpResponse.BodyHandlers.ofString())
                            .statusCode())
                    .isEqualTo(403);
        }
        assertThat(http.postForEntity(
                                path() + "/" + offer.id() + "/accept", Map.of("familiarityDelta", 100), String.class)
                        .getStatusCode()
                        .value())
                .isEqualTo(400);
        var original = SecurityContextHolder.getContext();
        try {
            var foreign = SecurityContextHolder.createEmptyContext();
            foreign.setAuthentication(
                    CurrentUser.authentication(new CurrentUser.Identity(UUID.randomUUID(), "MEMBER", 0, "other")));
            SecurityContextHolder.setContext(foreign);
            assertThatThrownBy(() -> invitations.pending(CHARACTER)).isInstanceOf(ResourceNotFoundException.class);
            assertThatThrownBy(() -> invitations.accept(CHARACTER, offer.id()))
                    .isInstanceOf(ResourceNotFoundException.class);
        } finally {
            SecurityContextHolder.setContext(original);
        }
        assertThat(gameplay.get(CHARACTER, offer.eventId()).event().status())
                .isEqualTo(CharacterEvent.Status.AVAILABLE);
    }

    @Autowired
    com.mortisai.character.CompleteCharacterReset completeReset;

    @Test
    void completeResetClearsDismissalCooldownAndPendingInvitationWork() {
        var dismissed = offer();
        invitations.dismiss(CHARACTER, dismissed.id());
        turn(TEXT);
        var before = states.get(CHARACTER);
        completeReset.reset(
                CHARACTER,
                new Versions(
                        before.relationship().version(),
                        before.emotion().version(),
                        before.settings().version()));
        drain();
        assertThat(invitations.pending(CHARACTER)).isNull();
        assertThat(offer().id()).isNotEqualTo(dismissed.id());
    }
}
