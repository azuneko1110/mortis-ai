package com.mortisai;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;
import com.mortisai.character.*;
import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.characterstate.*;
import com.mortisai.portrait.*;
import com.mortisai.conversation.*;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.generation.GenerationStore;
import java.nio.file.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.*;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.util.LinkedMultiValueMap;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
@AutoConfigureTestRestTemplate
@org.springframework.context.annotation.Import(AuthTestConfiguration.class)
@org.springframework.test.context.TestPropertySource(properties="mortis.security.cookie-secure=false")
@org.springframework.test.context.TestExecutionListeners(listeners=AuthenticatedFixture.class,mergeMode=org.springframework.test.context.TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@org.springframework.test.annotation.DirtiesContext(classMode=org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT)
class PortraitIT {
    @Container static final PostgreSQLContainer postgres=new PostgreSQLContainer(org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie").asCompatibleSubstituteFor("postgres"));
    static final Path files=temporary();
    static Path temporary(){try{return Files.createTempDirectory("mortis-portrait-it-");}catch(Exception e){throw new RuntimeException(e);}}
    @DynamicPropertySource static void database(DynamicPropertyRegistry p){p.add("spring.datasource.url",postgres::getJdbcUrl);p.add("spring.datasource.username",postgres::getUsername);p.add("spring.datasource.password",postgres::getPassword);p.add("mortis.portraits.directory",()->files.toString());}
    @Autowired CharacterService characters;@Autowired PortraitService portraits;@Autowired PortraitStore store;@Autowired PortraitCleanup cleanup;@Autowired CharacterStateService states;@Autowired ConversationService conversations;@Autowired GenerationStore generations;@Autowired JdbcTemplate jdbc;@Autowired TestRestTemplate http;
    @MockitoSpyBean PortraitStorage storage;
    UUID character(){return characters.create(new CharacterRequest("Portrait persona","Quiet",null,"Reserved","Brief")).id();}
    byte[] bytes(String format){try(var input=getClass().getResourceAsStream("/portraits/static."+format)){return input.readAllBytes();}catch(Exception e){throw new RuntimeException(e);}}
    Portraits.Metadata upload(UUID c,String expression){return portraits.upload(c,expression,new MockMultipartFile("file","../../portrait.png","text/plain",bytes("png")));}
    String key(UUID c,String expression){return jdbc.queryForObject("SELECT storage_key FROM character_portraits WHERE character_id=? AND expression=?",String.class,c,expression);}
    @Test void actualMultipartCachingIsolationSettingsAndDeletionRemainCompatible(){
        UUID a=character(),b=character();var part=new ByteArrayResource(bytes("webp")){@Override public String getFilename(){return "portrait.webp";}};var form=new LinkedMultiValueMap<String,Object>();form.add("file",part);var headers=new HttpHeaders();headers.setContentType(MediaType.MULTIPART_FORM_DATA);
        String base="/api/v1/characters/"+a;var saved=http.postForEntity(base+"/portraits/DEFAULT",new HttpEntity<>(form,headers),Portraits.Metadata.class);assertThat(saved.getStatusCode()).isEqualTo(HttpStatus.OK);assertThat(saved.getBody().contentType()).isEqualTo("image/png");
        var image=http.getForEntity(base+"/portraits/DEFAULT",byte[].class);assertThat(image.getStatusCode()).isEqualTo(HttpStatus.OK);assertThat(image.getHeaders().getFirst("X-Content-Type-Options")).isEqualTo("nosniff");
        var conditional=new HttpHeaders();conditional.setIfNoneMatch(image.getHeaders().getETag());assertThat(http.exchange(base+"/portraits/DEFAULT",HttpMethod.GET,new HttpEntity<>(conditional),byte[].class).getStatusCode()).isEqualTo(HttpStatus.NOT_MODIFIED);
        assertThat(http.getForEntity("/api/v1/characters/"+b+"/portraits/DEFAULT",String.class).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        var originalState=states.get(a);var happy=upload(a,"HAPPY");portraits.settings(a,new Portraits.Settings(true));characters.update(a,new CharacterRequest("Still same","",null,"Reserved","Brief"));assertThat(portraits.view(a).expressionVariantsEnabled()).isTrue();assertThat(portraits.view(a).selectedExpression()).isEqualTo("DEFAULT");
        var state=states.get(a);states.update(a,new CharacterState.Input(0,0,CharacterState.Stage.STRANGER,CharacterState.Mood.HAPPY,20,CharacterState.Mode.MANUAL,state.relationship().version(),state.emotion().version(),state.settings().version()));assertThat(portraits.view(a).selectedExpression()).isEqualTo("HAPPY");var beforeDisable=states.get(a);portraits.settings(a,new Portraits.Settings(false));assertThat(states.get(a)).isEqualTo(beforeDisable);assertThat(portraits.view(a).selectedExpression()).isEqualTo("DEFAULT");assertThat(store.find(a,"HAPPY").metadata().id()).isEqualTo(happy.id());
        String oldKey=key(a,"DEFAULT");var replacement=upload(a,"DEFAULT");assertThat(replacement.id()).isNotEqualTo(saved.getBody().id());assertThat(storage.exists(oldKey)).isFalse();assertThat(http.getForEntity(base+"/portraits/DEFAULT",byte[].class).getHeaders().getETag()).isNotEqualTo(image.getHeaders().getETag());
        portraits.delete(a,"HAPPY");assertThat(http.getForEntity(base+"/portraits/HAPPY",String.class).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        var conv=conversations.create(new CreateConversationRequest("Keep chat",a));var request=UUID.randomUUID();generations.begin(conv.id(),request,"Current");generations.complete(conv.id(),request,"Reply");String activeKey=key(a,"DEFAULT");characters.delete(a);assertThat(storage.exists(activeKey)).isFalse();assertThat(jdbc.queryForObject("SELECT count(*) FROM character_portraits WHERE character_id=?",Integer.class,a)).isZero();assertThat(conversations.get(conv.id()).characterId()).isNull();assertThat(generations.begin(conv.id(),request,"Current").assistant().content()).isEqualTo("Reply");assertThat(portraits.view(b).portraits()).isEmpty();
    }
    @Test void cleanupFailureIsDurableAndNeverDeletesNewReferencedObject(){
        UUID c=character();upload(c,"DEFAULT");String old=key(c,"DEFAULT");doThrow(new PortraitStorageException()).when(storage).delete(old);upload(c,"DEFAULT");String current=key(c,"DEFAULT");assertThat(storage.exists(old)).isTrue();assertThat(storage.exists(current)).isTrue();assertThat(jdbc.queryForObject("SELECT count(*) FROM portrait_cleanup WHERE storage_key=?",Integer.class,old)).isEqualTo(1);
        doCallRealMethod().when(storage).delete(old);cleanup.run();assertThat(storage.exists(old)).isFalse();assertThat(storage.exists(current)).isTrue();
        jdbc.update("INSERT INTO portrait_cleanup(storage_key) VALUES (?)",current);cleanup.run();assertThat(storage.exists(current)).isTrue();
    }
    @Test void metadataFailurePreservesPreviousPortraitAndNewFileCanBeRecovered(){
        UUID c=character();upload(c,"DEFAULT");String original=key(c,"DEFAULT");jdbc.execute("ALTER TABLE character_portraits RENAME TO unavailable_portraits");
        try{assertThatThrownBy(()->upload(c,"DEFAULT")).isInstanceOf(RuntimeException.class);}finally{jdbc.execute("ALTER TABLE unavailable_portraits RENAME TO character_portraits");}
        cleanup.run();assertThat(key(c,"DEFAULT")).isEqualTo(original);assertThat(storage.exists(original)).isTrue();assertThat(portraits.content(c,"DEFAULT").bytes()).isNotEmpty();
    }
    @Test void missingObjectsFallbackAndExpiredReservationsCannotBecomeMetadata(){
        UUID c=character();upload(c,"DEFAULT");upload(c,"HAPPY");String missing=key(c,"DEFAULT");storage.delete(missing);assertThat(portraits.view(c).selectedExpression()).isNull();assertThatThrownBy(()->portraits.content(c,"DEFAULT")).isInstanceOf(com.mortisai.common.exception.ResourceNotFoundException.class);
        String abandoned=UUID.randomUUID().toString();store.reserve(c,abandoned);storage.write(abandoned,bytes("png"));jdbc.update("UPDATE portrait_cleanup SET eligible_after=CURRENT_TIMESTAMP WHERE storage_key=?",abandoned);cleanup.run();assertThat(storage.exists(abandoned)).isFalse();assertThatThrownBy(()->store.replace(c,"CALM",abandoned,"file",new Portraits.Image(bytes("png"),4,3))).isInstanceOf(PortraitStorageException.class);
    }
    @Test void uniqueSlotsAndInvalidFormatsAreEnforced(){UUID c=character();upload(c,"DEFAULT");assertThatThrownBy(()->jdbc.update("INSERT INTO character_portraits SELECT ?,character_id,expression,?,original_filename,content_type,file_size,width,height,created_at,updated_at FROM character_portraits WHERE character_id=?",UUID.randomUUID(),UUID.randomUUID().toString(),c)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);assertThatThrownBy(()->portraits.upload(c,"DEFAULT",new MockMultipartFile("file","bad.svg","image/png","<svg/>".getBytes()))).isInstanceOf(com.mortisai.common.exception.InvalidReferenceException.class);}
}
