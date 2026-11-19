package com.mortisai;

import static com.mortisai.characterstate.CharacterState.*;
import static com.mortisai.characterevent.CharacterEvent.*;
import static org.assertj.core.api.Assertions.*;
import com.mortisai.character.CharacterService;
import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.characterstate.*;
import com.mortisai.characterevent.*;
import com.mortisai.conversation.*;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.generation.*;
import com.mortisai.progression.*;
import com.mortisai.security.CurrentUser;
import com.mortisai.common.exception.ResourceNotFoundException;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.*;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.context.*;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
@AutoConfigureTestRestTemplate
@Import({AuthTestConfiguration.class,ConversationProgressionIT.Beans.class})
@TestExecutionListeners(listeners=AuthenticatedFixture.class,mergeMode=TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@org.springframework.test.annotation.DirtiesContext(classMode=org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={"mortis.security.cookie-secure=false","mortis.progression.worker.enabled=false","mortis.events.first-practice.enabled=true"})
class FirstPracticeCharacterEventIT {
    static final UUID CHARACTER=UUID.randomUUID();
    static final String EVENT=FirstPracticeCharacterEvent.ID;
    @Container static final PostgreSQLContainer postgres=new PostgreSQLContainer(org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie").asCompatibleSubstituteFor("postgres"));
    @DynamicPropertySource static void configuration(DynamicPropertyRegistry p){p.add("spring.datasource.url",postgres::getJdbcUrl);p.add("spring.datasource.username",postgres::getUsername);p.add("spring.datasource.password",postgres::getPassword);p.add("mortis.events.first-practice.character-id",CHARACTER::toString);}
    @Autowired CharacterService characters;@Autowired CharacterStateService states;@Autowired CharacterEventGameplayService gameplay;@Autowired ConversationService conversations;
    @Autowired GenerationStore generations;@Autowired ConversationProgressionStore progression;@Autowired ConversationProgressionIT.Time clock;@Autowired ConversationProgressionIT.Calls calls;
    @Autowired JdbcTemplate jdbc;@Autowired org.springframework.boot.resttestclient.TestRestTemplate http;
    @org.springframework.boot.test.web.server.LocalServerPort int port;
    @BeforeEach void seed(){
        jdbc.execute("TRUNCATE characters,conversations,messages CASCADE");clock.reset();calls.calls.set(0);calls.allowGeneration=false;
        jdbc.update("INSERT INTO characters(id,owner_id,name,description,personality,system_prompt,created_at,updated_at) VALUES (?,?,'Practice companion','','Enjoys patient guitar practice','Keep a grounded speaking style',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",CHARACTER,CurrentUser.id());
    }
    @AfterEach void noProviderRequests(){assertThat(calls.calls.get()).isZero();}
    void save(int f,int t,Stage stage,boolean enabled){var state=states.get(CHARACTER);states.update(CHARACTER,new Input(f,t,stage,Mood.NEUTRAL,0,Mode.MANUAL,state.relationship().version(),state.emotion().version(),state.settings().version(),enabled));}
    void reset(){var s=states.get(CHARACTER);states.reset(CHARACTER,new Versions(s.relationship().version(),s.emotion().version(),s.settings().version()));}
    UUID conversation(){return conversations.create(new CreateConversationRequest("Disposable practice",CHARACTER)).id();}
    EventGameplay.StartRequest start(UUID attempt,long epoch){return new EventGameplay.StartRequest(FirstPracticeCharacterEvent.VERSION,epoch,attempt);}
    EventGameplay.ChoiceRequest choice(UUID attempt,long epoch,String choice){return new EventGameplay.ChoiceRequest(FirstPracticeCharacterEvent.VERSION,epoch,attempt,choice);}
    @Test void actualBasicCreditsUnlockThePilotWithoutPromotingOrStartingIt() {
        save(0,0,Stage.STRANGER,true);
        assertThat(gameplay.get(CHARACTER,EVENT).event().status()).isEqualTo(Status.LOCKED);
        var began=clock.instant();
        for(int i=0;i<10;i++) {
            UUID conv=conversation(),id=generations.key(conv,UUID.randomUUID());generations.begin(conv,id,ConversationProgressionIT.TEXTS.get(i));generations.complete(conv,id,ConversationProgressionIT.ASSISTANT);
            var work=progression.claimNext();assertThat(work).isNotNull();assertThat(progression.process(work)).isTrue();
            if(i<9){assertThat(gameplay.get(CHARACTER,EVENT).event().status()).isEqualTo(Status.LOCKED);clock.advance(java.time.Duration.ofSeconds(120));}
        }
        assertThat(java.time.Duration.between(began,clock.instant())).isEqualTo(java.time.Duration.ofMinutes(18));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_turn_progression WHERE credited",Integer.class)).isEqualTo(10);
        assertThat(states.get(CHARACTER).relationship()).satisfies(r->{assertThat(r.familiarity()).isEqualTo(10);assertThat(r.trust()).isEqualTo(5);assertThat(r.stage()).isEqualTo(Stage.STRANGER);});
        assertThat(gameplay.get(CHARACTER,EVENT).event().status()).isEqualTo(Status.AVAILABLE);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_event_progress",Integer.class)).isZero();
        UUID attempt=UUID.randomUUID();var scene=gameplay.start(CHARACTER,EVENT,start(attempt,0));assertThat(scene.choices()).hasSize(3);
        assertThat(gameplay.choose(CHARACTER,EVENT,choice(attempt,0,"encourage")).relationship().stage()).isEqualTo(Stage.ACQUAINTANCE);
    }
    @ParameterizedTest @CsvSource({"encourage,1,2","keep-time,2,1","take-it-easy,1,1"})
    void everyChoiceCommitsOneStageOnceAndPreservesLiteralAuthoredText(String selected,int f,int t) {
        save(10,5,Stage.STRANGER,false);UUID attempt=UUID.randomUUID();var input=start(attempt,0);
        var scene=gameplay.start(CHARACTER,EVENT,input);assertThat(gameplay.start(CHARACTER,EVENT,input)).isEqualTo(scene);
        var definition=FirstPracticeCharacterEvent.definition(CHARACTER);
        assertThat(scene.introduction()).isEqualTo(definition.presentation().introduction());
        assertThat(scene.choices()).extracting(EventGameplay.ChoiceView::text).containsExactlyElementsOf(definition.presentation().choices().stream().map(Choice::text).toList());
        var receipt=gameplay.choose(CHARACTER,EVENT,choice(attempt,0,selected));
        assertThat(receipt.familiarityChange()).isEqualTo(f);assertThat(receipt.trustChange()).isEqualTo(t);assertThat(receipt.relationship().stage()).isEqualTo(Stage.ACQUAINTANCE);
        assertThat(receipt.narration()).isEqualTo(definition.presentation().outcomeNarration().get(receipt.outcomeId()));
        assertThat(gameplay.choose(CHARACTER,EVENT,choice(attempt,0,selected))).isEqualTo(receipt);
        assertThat(gameplay.get(CHARACTER,EVENT).resolution()).isEqualTo(receipt);
        assertThatThrownBy(()->gameplay.choose(CHARACTER,EVENT,choice(attempt,0,selected.equals("encourage")?"keep-time":"encourage"))).isInstanceOf(EventProblem.class);
        assertThat(states.get(CHARACTER).relationship()).isEqualTo(receipt.relationship());
    }
    @Test void conversationDeletionAndResetPreserveHistoryAndFenceOldAttempts() {
        save(10,10,Stage.STRANGER,true);UUID conv=conversation(),remaining=conversation(),old=UUID.randomUUID();
        gameplay.start(CHARACTER,EVENT,start(old,0));var receipt=gameplay.choose(CHARACTER,EVENT,choice(old,0,"keep-time"));
        conversations.delete(conv);assertThat(gameplay.get(CHARACTER,EVENT).resolution()).isEqualTo(receipt);assertThat(conversations.get(remaining).characterId()).isEqualTo(CHARACTER);
        reset();assertThat(states.get(CHARACTER).settings().basicProgressionEnabled()).isFalse();assertThat(states.get(CHARACTER).relationship().familiarity()).isZero();assertThat(states.get(CHARACTER).relationship().trust()).isZero();
        assertThat(gameplay.get(CHARACTER,EVENT).event().status()).isEqualTo(Status.LOCKED);assertThat(gameplay.get(CHARACTER,EVENT).event().epoch()).isEqualTo(1);
        save(10,10,Stage.STRANGER,false);
        assertThatThrownBy(()->gameplay.start(CHARACTER,EVENT,start(old,0))).isInstanceOf(EventProblem.class);
        assertThatThrownBy(()->gameplay.choose(CHARACTER,EVENT,choice(old,0,"keep-time"))).isInstanceOf(EventProblem.class);
        UUID next=UUID.randomUUID();gameplay.start(CHARACTER,EVENT,start(next,1));assertThat(gameplay.choose(CHARACTER,EVENT,choice(next,1,"take-it-easy")).relationship().stage()).isEqualTo(Stage.ACQUAINTANCE);
        assertThat(conversations.get(remaining).characterId()).isEqualTo(CHARACTER);
    }
    @Test void chatAfterACompletedEventReceivesTheNewStageWithoutTheEventStory() {
        save(10, 5, Stage.STRANGER, false);
        UUID attempt = UUID.randomUUID();
        var scene = gameplay.start(CHARACTER, EVENT, start(attempt, 0));
        var receipt = gameplay.choose(CHARACTER, EVENT, choice(attempt, 0, "encourage"));

        var turns = generations.begin(conversation(), UUID.randomUUID(), "Hello").context().input();
        assertThat(turns).extracting(ConversationContextBuilder.Turn::role).containsExactly("system", "developer", "user");
        assertThat(turns.get(1).content()).contains("Relationship stage: ACQUAINTANCE", "personal matters guarded");
        assertThat(turns).allSatisfy(turn -> assertThat(turn.content())
                .doesNotContain(EVENT, receipt.title(), scene.introduction(), receipt.narration()));
        assertThat(turns.getLast().content()).isEqualTo("Hello");
    }
    @Test void exactCharacterOwnerCsrfAndServerOwnedRewardsAreEnforcedByTheApi() throws Exception {
        UUID sameName=characters.create(new CharacterRequest("Practice companion","","moon","Enjoys guitar practice","")).id();
        assertThat(gameplay.list(sameName)).noneMatch(e->e.eventId().equals(EVENT));
        String base="/api/v1/characters/"+CHARACTER+"/events/"+EVENT;
        try(var client=java.net.http.HttpClient.newHttpClient()) {
            var request=java.net.http.HttpRequest.newBuilder(java.net.URI.create("http://localhost:"+port+base+"/start"))
                    .header("Cookie",AuthenticatedFixture.cookie()).header("Content-Type","application/json").POST(java.net.http.HttpRequest.BodyPublishers.ofString("{}")).build();
            assertThat(client.send(request,java.net.http.HttpResponse.BodyHandlers.ofString()).statusCode()).isEqualTo(403);
        }
        assertThat(http.getForEntity("/api/v1/characters/"+sameName+"/events/"+EVENT,String.class).getStatusCode().value()).isEqualTo(404);
        assertThat(http.postForEntity(base+"/start",start(UUID.randomUUID(),0),String.class).getStatusCode().value()).isEqualTo(409);
        save(10,10,Stage.ACQUAINTANCE,false);assertThat(gameplay.get(CHARACTER,EVENT).event().status()).isEqualTo(Status.LOCKED);
        save(10,10,Stage.STRANGER,false);UUID attempt=UUID.randomUUID();
        assertThat(http.postForEntity(base+"/start",start(attempt,0),String.class).getStatusCode().value()).isEqualTo(200);
        var forged=Map.of("definitionVersion",FirstPracticeCharacterEvent.VERSION,"epoch",0,"attemptId",attempt,"choiceId","encourage","familiarityDelta",100);
        assertThat(http.postForEntity(base+"/choices",forged,String.class).getStatusCode().value()).isEqualTo(400);
        var security=SecurityContextHolder.getContext();try {
            var foreign=SecurityContextHolder.createEmptyContext();foreign.setAuthentication(CurrentUser.authentication(new CurrentUser.Identity(UUID.randomUUID(),"MEMBER",0,"other")));SecurityContextHolder.setContext(foreign);
            assertThatThrownBy(()->gameplay.list(CHARACTER)).isInstanceOf(ResourceNotFoundException.class);
            assertThatThrownBy(()->gameplay.choose(CHARACTER,EVENT,choice(attempt,0,"encourage"))).isInstanceOf(ResourceNotFoundException.class);
        } finally {SecurityContextHolder.setContext(security);}
        assertThat(states.get(CHARACTER).relationship().familiarity()).isEqualTo(10);
    }
    @Test void aVersionOneAttemptResumesAndCompletesAfterVersionTwoIsRegistered() {
        save(10,10,Stage.STRANGER,false);UUID attempt=UUID.randomUUID();
        jdbc.update("INSERT INTO character_event_epochs(character_id) VALUES (?)",CHARACTER);
        jdbc.update("INSERT INTO character_event_progress(character_id,event_id,definition_version,epoch,attempt_id,status,started_at) VALUES (?,?,1,0,?,'IN_PROGRESS',?)",CHARACTER,EVENT,attempt,java.sql.Timestamp.from(clock.instant()));
        var scene=gameplay.get(CHARACTER,EVENT);
        assertThat(scene.event().definitionVersion()).isEqualTo(1);assertThat(scene.content()).isNull();
        assertThat(scene.introduction()).isEqualTo(FirstPracticeCharacterEvent.definition(CHARACTER).presentation().introduction());
        assertThat(gameplay.start(CHARACTER,EVENT,new EventGameplay.StartRequest(1,0L,attempt))).isEqualTo(scene);
        var oldChoice=new EventGameplay.ChoiceRequest(1,0L,attempt,"encourage");
        var receipt=gameplay.choose(CHARACTER,EVENT,oldChoice);assertThat(receipt.content()).isNull();assertThat(receipt.definitionVersion()).isEqualTo(1);
        assertThat(receipt.title()).isEqualTo(FirstPracticeCharacterEvent.definition(CHARACTER).presentation().title());
        String stored=jdbc.queryForObject("SELECT resolution::text FROM character_event_progress WHERE character_id=? AND event_id=?",String.class,CHARACTER,EVENT);
        assertThat(stored).doesNotContain("\"content\"");
        save(25,30,Stage.ACQUAINTANCE,false);
        assertThat(gameplay.get(CHARACTER,EVENT).resolution()).isEqualTo(receipt);
        assertThat(gameplay.choose(CHARACTER,EVENT,oldChoice)).isEqualTo(receipt);
        assertThat(jdbc.queryForObject("SELECT resolution::text FROM character_event_progress WHERE character_id=? AND event_id=?",String.class,CHARACTER,EVENT)).isEqualTo(stored);
        reset();save(10,10,Stage.STRANGER,false);assertThat(gameplay.get(CHARACTER,EVENT).event().definitionVersion()).isEqualTo(4);
    }
    @Test void versionTwoSceneAndHistoricalOutcomeAreTypedLocalizedAndStoredAtomically() {
        save(10,10,Stage.STRANGER,false);UUID attempt=UUID.randomUUID();var scene=gameplay.start(CHARACTER,EVENT,start(attempt,0));
        assertThat(scene.content()).isEqualTo(FirstPracticeCharacterEvent.structuredDefinition(CHARACTER).presentation().sceneContent());
        assertThat(scene.content().locales().get("en").blocks()).extracting(Block::type).containsExactly("narration","dialogue","narration","dialogue");
        var receipt=gameplay.choose(CHARACTER,EVENT,choice(attempt,0,"keep-time"));
        assertThat(receipt.content()).isEqualTo(FirstPracticeCharacterEvent.structuredDefinition(CHARACTER).presentation().outcomeContent().get("in-time"));
        String stored=jdbc.queryForObject("SELECT resolution::text FROM character_event_progress WHERE character_id=? AND event_id=?",String.class,CHARACTER,EVENT);
        save(30,30,Stage.ACQUAINTANCE,false);
        assertThat(gameplay.get(CHARACTER,EVENT).resolution()).isEqualTo(receipt);assertThat(gameplay.choose(CHARACTER,EVENT,choice(attempt,0,"keep-time"))).isEqualTo(receipt);
        assertThat(jdbc.queryForObject("SELECT resolution::text FROM character_event_progress WHERE character_id=? AND event_id=?",String.class,CHARACTER,EVENT)).isEqualTo(stored);
    }

    @ParameterizedTest @org.junit.jupiter.params.provider.ValueSource(ints={1,2,3})
    void archivedAttemptsKeepTheirOriginalGateAndReceipt(int version){
        save(10,5,Stage.STRANGER,false);UUID attempt=UUID.randomUUID();
        jdbc.update("INSERT INTO character_event_progress(character_id,event_id,definition_version,epoch,attempt_id,status,started_at) VALUES (?,?,?,0,?,'IN_PROGRESS',?)",CHARACTER,EVENT,version,attempt,java.sql.Timestamp.from(clock.instant()));
        assertThat(gameplay.get(CHARACTER,EVENT).event().definitionVersion()).isEqualTo(version);
        var input=new EventGameplay.ChoiceRequest(version,0L,attempt,"encourage");
        assertThatThrownBy(()->gameplay.choose(CHARACTER,EVENT,input)).isInstanceOf(EventProblem.class);
        save(10,10,Stage.STRANGER,false);
        assertThat(gameplay.start(CHARACTER,EVENT,new EventGameplay.StartRequest(version,0L,attempt)).event().attemptId()).isEqualTo(attempt);
        var receipt=gameplay.choose(CHARACTER,EVENT,input);
        assertThat(receipt.definitionVersion()).isEqualTo(version);
        String stored=jdbc.queryForObject("SELECT resolution::text FROM character_event_progress WHERE character_id=?",String.class,CHARACTER);
        assertThat(gameplay.choose(CHARACTER,EVENT,input)).isEqualTo(receipt);
        assertThat(gameplay.get(CHARACTER,EVENT).resolution()).isEqualTo(receipt);
        assertThat(jdbc.queryForObject("SELECT resolution::text FROM character_event_progress WHERE character_id=?",String.class,CHARACTER)).isEqualTo(stored);
    }
    @Test void manualManagementUsesNewMinimumWithoutAutomaticPromotion(){
        save(9,5,Stage.STRANGER,false);assertThatThrownBy(()->save(9,5,Stage.ACQUAINTANCE,false)).isInstanceOf(com.mortisai.common.exception.InvalidReferenceException.class);
        save(10,4,Stage.STRANGER,false);assertThatThrownBy(()->save(10,4,Stage.ACQUAINTANCE,false)).isInstanceOf(com.mortisai.common.exception.InvalidReferenceException.class);
        save(10,5,Stage.STRANGER,false);assertThat(states.get(CHARACTER).relationship().stage()).isEqualTo(Stage.STRANGER);
        save(10,5,Stage.ACQUAINTANCE,false);assertThat(states.get(CHARACTER).relationship().stage()).isEqualTo(Stage.ACQUAINTANCE);
    }

}
