package com.mortisai;

import static com.mortisai.characterstate.CharacterState.*;
import com.mortisai.characterstate.*;
import com.mortisai.character.CharacterService;
import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.conversation.ConversationService;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.generation.GenerationStore;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;
import static org.assertj.core.api.Assertions.*;

@Testcontainers
@AutoConfigureTestRestTemplate
@org.springframework.context.annotation.Import(AuthTestConfiguration.class)
@org.springframework.test.context.TestPropertySource(properties="mortis.security.cookie-secure=false")
@org.springframework.test.context.TestExecutionListeners(listeners=AuthenticatedFixture.class,mergeMode=org.springframework.test.context.TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@org.springframework.test.annotation.DirtiesContext(classMode=org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT)
class CharacterStateIT {
    @Container static final PostgreSQLContainer postgres=new PostgreSQLContainer(org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie").asCompatibleSubstituteFor("postgres"));
    @DynamicPropertySource static void database(DynamicPropertyRegistry p){p.add("spring.datasource.url",postgres::getJdbcUrl);p.add("spring.datasource.username",postgres::getUsername);p.add("spring.datasource.password",postgres::getPassword);}
    @Autowired CharacterStateService states;@Autowired StateEvaluationStore jobs;@Autowired CharacterService characters;@Autowired ConversationService conversations;@Autowired GenerationStore generations;@Autowired JdbcTemplate jdbc;@Autowired TestRestTemplate http;
    @BeforeEach void clean(){jdbc.execute("TRUNCATE portrait_cleanup,character_portraits,character_lore_entries,conversation_summary_jobs,conversation_summaries,character_state_evaluation_turns,character_state_evaluations,character_state_settings,character_emotions,character_relationships,memory_llm_turns,memory_llm_jobs,memory_embeddings,memory_extraction_receipts,memory_exclusions,character_memories,character_memory_settings,chat_generations,messages,conversations,characters");}
    UUID character(){return characters.create(new CharacterRequest("State persona","Quiet","moon","Reserved","Use Chinese")).id();}
    Input input(View v,int f,int t,Stage stage,Mood mood,int intensity,Mode mode){return new Input(f,t,stage,mood,intensity,mode,v.relationship().version(),v.emotion().version(),v.settings().version());}
    View optIn(UUID c){return states.update(c,input(states.get(c),0,0,Stage.STRANGER,Mood.NEUTRAL,0,Mode.LLM_ASSISTED));}
    UUID completed(UUID c,String user){UUID conv=conversations.create(new CreateConversationRequest("State test",c)).id(),request=UUID.randomUUID();generations.begin(conv,request,user);generations.complete(conv,request,"We discussed that together thoughtfully.");return request;}
    void batch(UUID c){completed(c,"We completed a poem together.");completed(c,"We solved a puzzle together.");completed(c,"We planned a story together.");}
    StateEvidence.Proposal positive(StateEvaluationStore.Batch batch){var refs=batch.turns().stream().limit(2).map(t->new StateEvidence.Evidence(t.requestId(),StateEvidence.Kind.SHARED_ACTIVITY,t.user(),t.assistant())).toList();return new StateEvidence.Proposal(2,0,Mood.HAPPY,10,refs);}
    @Test void defaultsManualPersistenceAndIsolation(){UUID a=character(),b=character();var before=states.get(a);assertThat(before.settings().mode()).isEqualTo(Mode.MANUAL);assertThat(before.relationship().stage()).isEqualTo(Stage.STRANGER);assertThat(jdbc.queryForObject("SELECT count(*) FROM character_relationships",Integer.class)).isZero();
        var saved=states.update(a,input(before,15,20,Stage.ACQUAINTANCE,Mood.CALM,30,Mode.MANUAL));assertThat(states.get(a)).isEqualTo(saved);assertThat(states.get(b).relationship().familiarity()).isZero();assertThat(saved.relationship().version()).isEqualTo(1);assertThat(characters.get(a).personality()).isEqualTo("Reserved");}
    @Test void apiValidationAndOptimisticConflictAreSafe(){UUID c=character();var initial=states.get(c);String path="/api/v1/characters/"+c+"/state";
        assertThat(http.exchange(path,HttpMethod.PUT,new HttpEntity<>(input(initial,101,0,Stage.STRANGER,Mood.NEUTRAL,0,Mode.MANUAL)),String.class).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(http.exchange(path,HttpMethod.PUT,new HttpEntity<>(input(initial,100,100,Stage.CLOSE,Mood.NEUTRAL,0,Mode.MANUAL)),String.class).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(http.exchange(path,HttpMethod.PUT,new HttpEntity<>(input(initial,0,0,Stage.STRANGER,Mood.HAPPY,0,Mode.MANUAL)),String.class).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        states.update(c,input(initial,10,10,Stage.ACQUAINTANCE,Mood.NEUTRAL,0,Mode.MANUAL));var stale=http.exchange(path,HttpMethod.PUT,new HttpEntity<>(input(initial,20,20,Stage.ACQUAINTANCE,Mood.NEUTRAL,0,Mode.MANUAL)),String.class);assertThat(stale.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);assertThat(stale.getBody()).contains("state_conflict");
        assertThatThrownBy(()->jdbc.update("UPDATE character_emotions SET intensity=101 WHERE character_id=?",c)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(http.getForEntity("/api/v1/characters/"+UUID.randomUUID()+"/state",String.class).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);}
    @Test void lazyDecayDoesNotWriteOrAdvanceVersions(){UUID c=character();var saved=states.update(c,input(states.get(c),0,0,Stage.STRANGER,Mood.HAPPY,20,Mode.MANUAL));jdbc.update("UPDATE character_emotions SET updated_at=CURRENT_TIMESTAMP-interval '2 hours' WHERE character_id=?",c);
        var read=states.get(c);assertThat(read.emotion().mood()).isEqualTo(Mood.NEUTRAL);assertThat(read.emotion().intensity()).isZero();assertThat(read.emotion().version()).isEqualTo(saved.emotion().version());assertThat(jdbc.queryForObject("SELECT intensity FROM character_emotions WHERE character_id=?",Integer.class,c)).isEqualTo(20);}
    @Test void noOpEvaluationDoesNotRefreshAnOldMoodOrDelayItsDecay(){
        UUID c=character();states.update(c,input(states.get(c),0,0,Stage.STRANGER,Mood.CALM,20,Mode.LLM_ASSISTED));jdbc.update("UPDATE character_emotions SET updated_at=CURRENT_TIMESTAMP-interval '2 hours' WHERE character_id=?",c);var at=jdbc.queryForObject("SELECT updated_at FROM character_emotions WHERE character_id=?",java.sql.Timestamp.class,c);
        batch(c);UUID id=UUID.randomUUID();jobs.prepare(c,id);jobs.start(c,id);jobs.complete(c,id,new StateEvidence.Proposal(0,0,Mood.NEUTRAL,0,List.of()));
        assertThat(jobs.get(c,id).status()).isEqualTo("completed");assertThat(states.get(c).emotion().mood()).isEqualTo(Mood.NEUTRAL);assertThat(jdbc.queryForObject("SELECT intensity FROM character_emotions WHERE character_id=?",Integer.class,c)).isEqualTo(20);assertThat(jdbc.queryForObject("SELECT updated_at FROM character_emotions WHERE character_id=?",java.sql.Timestamp.class,c)).isEqualTo(at);
    }
    @Test void contextAcrossChatsPreservesPersonalityAndMemoryBudget(){UUID c=character();states.update(c,input(states.get(c),15,20,Stage.ACQUAINTANCE,Mood.CALM,20,Mode.MANUAL));for(int i=0;i<2;i++){UUID conv=conversations.create(new CreateConversationRequest("Context",c)).id();var context=generations.begin(conv,UUID.randomUUID(),"Current").context();assertThat(context.input().get(1).content()).contains("Reserved","Use Chinese","ACQUAINTANCE","CALM","subordinate to stable personality");assertThat(context.input().getLast().content()).isEqualTo("Current");}}
    @Test void resetRetainsChatsMemoriesAndCheckpointsWhileConversationDeleteRetainsState(){UUID c=character();states.update(c,input(states.get(c),20,20,Stage.ACQUAINTANCE,Mood.HAPPY,20,Mode.MANUAL));UUID conv=conversations.create(new CreateConversationRequest("Keep",c)).id();jdbc.update("INSERT INTO character_memories(id,character_id,category,content,normalized_content,source,created_at,updated_at) VALUES (?,?,'OTHER','Keep this memory','keepthismemory','MANUAL',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",UUID.randomUUID(),c);
        var v=states.get(c);var reset=states.reset(c,new Versions(v.relationship().version(),v.emotion().version(),v.settings().version()));assertThat(reset.relationship().stage()).isEqualTo(Stage.STRANGER);assertThat(reset.settings().mode()).isEqualTo(Mode.MANUAL);assertThat(jdbc.queryForObject("SELECT count(*) FROM character_memories",Integer.class)).isEqualTo(1);assertThat(conversations.get(conv)).isNotNull();
        conversations.delete(conv);assertThat(states.get(c)).isEqualTo(reset);characters.delete(c);assertThat(jdbc.queryForObject("SELECT count(*) FROM character_relationships",Integer.class)).isZero();assertThat(jdbc.queryForObject("SELECT count(*) FROM character_emotions",Integer.class)).isZero();}
    @Test void explicitEvaluationAppliesOnceAndNeverPromotesStageFromScores(){UUID c=character();optIn(c);batch(c);UUID id=UUID.randomUUID();assertThat(jobs.prepare(c,id).status()).isEqualTo("queued");var batch=jobs.start(c,id);assertThat(batch).isNotNull();assertThat(jobs.start(c,id)).isNull();jobs.complete(c,id,positive(batch));jobs.complete(c,id,positive(batch));
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(2);assertThat(states.get(c).relationship().stage()).isEqualTo(Stage.STRANGER);assertThat(states.get(c).emotion().mood()).isEqualTo(Mood.HAPPY);assertThat(jobs.prepare(c,id).status()).isEqualTo("completed");assertThatThrownBy(()->jobs.prepare(c,UUID.randomUUID())).isInstanceOf(com.mortisai.common.exception.InvalidReferenceException.class);
        assertThat(jdbc.queryForObject("SELECT evidence_refs::text FROM character_state_evaluations WHERE id=?",String.class,id)).contains("SHARED_ACTIVITY").doesNotContain("poem","thoughtfully");}
    @Test void manualEditResetOptOutAndPersonalityChangesRejectDelayedResults(){
        for(String change:List.of("edit","reset","optout","personality")){UUID c=character();optIn(c);batch(c);UUID id=UUID.randomUUID();jobs.prepare(c,id);var batch=jobs.start(c,id);var view=states.get(c);
            if(change.equals("reset"))states.reset(c,new Versions(view.relationship().version(),view.emotion().version(),view.settings().version()));
            else if(change.equals("personality"))characters.update(c,new CharacterRequest("State persona","Quiet","moon","New personality","Use Chinese"));
            else states.update(c,input(view,10,10,Stage.ACQUAINTANCE,Mood.CALM,5,change.equals("optout")?Mode.OFF:Mode.LLM_ASSISTED));
            var before=states.get(c);jobs.complete(c,id,positive(batch));assertThat(jobs.get(c,id).status()).isEqualTo("stale");assertThat(states.get(c)).isEqualTo(before);
        }
    }
    @Test void cancelledFailedIncompleteAndOldTurnsAreIneligibleAndReceiptRetryIsIdempotent(){UUID c=character();completed(c,"We completed an old activity.");optIn(c);
        for(boolean cancelled:List.of(true,false)){UUID conv=conversations.create(new CreateConversationRequest("Failed",c)).id(),id=UUID.randomUUID();generations.begin(conv,id,"We completed a poem together.");generations.fail(conv,id,cancelled);}
        UUID request=completed(c,"We completed a poem together.");UUID conv=jdbc.queryForObject("SELECT conversation_id FROM chat_generations WHERE request_id=?",UUID.class,request);assertThat(generations.begin(conv,request,"We completed a poem together.").assistant()).isNotNull();assertThatThrownBy(()->jobs.prepare(c,UUID.randomUUID())).isInstanceOf(com.mortisai.common.exception.InvalidReferenceException.class);assertThat(states.get(c).relationship().familiarity()).isZero();}
    @Test void concurrentSavesAndEvaluationsCannotLoseUpdatesOrDuplicateCalls() throws Exception {UUID c=character();var initial=states.get(c);var value=input(initial,10,10,Stage.ACQUAINTANCE,Mood.NEUTRAL,0,Mode.LLM_ASSISTED);
        try(var executor=Executors.newVirtualThreadPerTaskExecutor()){var results=new ArrayList<Future<Boolean>>();for(int i=0;i<4;i++)results.add(executor.submit(com.mortisai.security.CurrentUser.callable(()->{try{states.update(c,value);return true;}catch(StateConflict e){return false;}})));int successes=0;for(var result:results)if(result.get())successes++;assertThat(successes).isEqualTo(1);
            batch(c);results.clear();for(int i=0;i<4;i++)results.add(executor.submit(com.mortisai.security.CurrentUser.callable(()->{try{jobs.prepare(c,UUID.randomUUID());return true;}catch(StateConflict e){return false;}})));successes=0;for(var result:results)if(result.get())successes++;assertThat(successes).isEqualTo(1);}
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_state_evaluation_turns",Integer.class)).isEqualTo(3);}
    @Test void deletedSourcesAndRecoveredJobsCannotCommitAndCrossCharacterJobAccessFails(){UUID c=character(),other=character();optIn(c);batch(c);UUID id=UUID.randomUUID();jobs.prepare(c,id);var batch=jobs.start(c,id);assertThatThrownBy(()->jobs.get(other,id)).isInstanceOf(com.mortisai.common.exception.ResourceNotFoundException.class);
        UUID conv=jdbc.queryForObject("SELECT conversation_id FROM chat_generations WHERE request_id=?",UUID.class,batch.turns().getFirst().requestId());conversations.delete(conv);jobs.complete(c,id,positive(batch));assertThat(jobs.get(c,id).status()).isEqualTo("stale");assertThat(states.get(c).relationship().familiarity()).isZero();
        UUID next=character();optIn(next);batch(next);UUID recovered=UUID.randomUUID();jobs.prepare(next,recovered);var pending=jobs.start(next,recovered);jobs.recover();jobs.complete(next,recovered,positive(pending));assertThat(jobs.get(next,recovered).status()).isEqualTo("failed");assertThat(states.get(next).relationship().familiarity()).isZero();}
}
