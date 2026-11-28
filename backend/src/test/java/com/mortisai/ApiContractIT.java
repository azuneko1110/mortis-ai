package com.mortisai;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.annotation.JsonInclude;
import io.swagger.v3.core.jackson.ModelResolver;
import io.swagger.v3.core.jackson.TypeNameResolver;
import io.swagger.v3.core.util.Json31;
import io.swagger.v3.oas.models.media.Schema;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springdoc.core.customizers.PropertyCustomizer;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestExecutionListeners;
import org.springframework.test.context.TestPropertySource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Keeps {@code api/openapi.json} identical to the REST contract the controllers actually expose.
 *
 * <p>springdoc is a test-scoped dependency and is enabled only for this class, at a path under the
 * authenticated {@code /api/v1} prefix, so the production application never serves a spec. When the
 * API changes on purpose, regenerate the committed file with
 * {@code ./mvnw verify -Pintegration -Dit.test=ApiContractIT -Dapi.contract.update=true}, then run
 * {@code pnpm api:types} in {@code frontend/}.
 */
@Testcontainers
@AutoConfigureTestRestTemplate
@TestPropertySource(
        properties = {
            "mortis.security.cookie-secure=false",
            "springdoc.api-docs.enabled=true",
            "springdoc.api-docs.path=/api/v1/openapi",
            "springdoc.api-docs.version=openapi_3_1",
            "springdoc.paths-to-match=/api/**",
            "springdoc.writer-with-order-by-keys=true",
            "mortis.progression.worker.enabled=false",
            "mortis.events.invitations.worker.enabled=false"
        })
@TestExecutionListeners(
        listeners = AuthenticatedFixture.class,
        mergeMode = TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import({AuthTestConfiguration.class, ApiContractIT.ResponseContract.class})
class ApiContractIT {
    static final Path SPEC = Path.of("..", "api", "openapi.json");

    /**
     * Jackson writes every record component on every response unless it opts out with
     * {@code @JsonInclude}, so response schemas list all other properties as required. Request
     * schemas are left alone: clients may omit fields there and validation decides.
     */
    @TestConfiguration(proxyBeanMethods = false)
    static class ResponseContract {
        static final String OPTIONAL = "x-mortis-optional";
        static final Set<JsonInclude.Include> OMITTED =
                EnumSet.of(JsonInclude.Include.NON_NULL, JsonInclude.Include.NON_EMPTY, JsonInclude.Include.NON_ABSENT);

        /**
         * Names nested types after their enclosing class ({@code MemoryService.Settings}). Simple names
         * alone collide: several distinct {@code Settings}, {@code Input}, {@code View} and {@code Job}
         * records would otherwise be merged into one schema.
         */
        @Bean
        ModelResolver qualifiedNestedNames() {
            return new ModelResolver(Json31.mapper(), new TypeNameResolver() {
                        @Override
                        protected String nameForClass(Class<?> type, Set<Options> options) {
                            String name = super.nameForClass(type, options);
                            for (Class<?> outer = type.getEnclosingClass();
                                    outer != null;
                                    outer = outer.getEnclosingClass()) name = outer.getSimpleName() + "." + name;
                            return name;
                        }
                    })
                    .openapi31(true);
        }

        @Bean
        PropertyCustomizer omittableProperties() {
            return (property, type) -> {
                if (type != null && type.getCtxAnnotations() != null)
                    for (var annotation : type.getCtxAnnotations())
                        if (annotation instanceof JsonInclude include && OMITTED.contains(include.value()))
                            property.addExtension(OPTIONAL, true);
                return property;
            };
        }

        @Bean
        @SuppressWarnings({"rawtypes", "unchecked"})
        OpenApiCustomizer requiredResponseFields() {
            return api -> {
                Map<String, Schema> schemas = api.getComponents().getSchemas();
                var reachable = new TreeSet<String>();
                api.getPaths()
                        .values()
                        .forEach(item -> item.readOperations().forEach(operation -> {
                            if (operation.getResponses() == null) return;
                            operation.getResponses().values().forEach(response -> {
                                if (response.getContent() != null)
                                    response.getContent()
                                            .values()
                                            .forEach(media -> collect(media.getSchema(), schemas, reachable));
                            });
                        }));
                for (var name : reachable) {
                    Schema<?> schema = schemas.get(name);
                    if (schema == null || schema.getProperties() == null) continue;
                    var required = new ArrayList<String>();
                    schema.getProperties().forEach((key, property) -> {
                        if (property.getExtensions() == null
                                || !property.getExtensions().containsKey(OPTIONAL)) required.add(key);
                    });
                    schema.setRequired(required.isEmpty() ? null : required);
                }
                for (Schema<?> schema : schemas.values()) strip(schema);
            };
        }

        /** Removes the temporary marker from a schema and everything nested in it. */
        static void strip(Schema<?> schema) {
            if (schema == null) return;
            if (schema.getExtensions() != null) {
                schema.getExtensions().remove(OPTIONAL);
                if (schema.getExtensions().isEmpty()) schema.setExtensions(null);
            }
            if (schema.getProperties() != null) schema.getProperties().values().forEach(ResponseContract::strip);
            strip(schema.getItems());
            if (schema.getAdditionalProperties() instanceof Schema<?> values) strip(values);
        }

        @SuppressWarnings("rawtypes")
        static void collect(Schema<?> schema, Map<String, Schema> all, Set<String> seen) {
            if (schema == null) return;
            if (schema.get$ref() != null) {
                String name = schema.get$ref().substring(schema.get$ref().lastIndexOf('/') + 1);
                if (seen.add(name)) collect(all.get(name), all, seen);
                return;
            }
            if (schema.getProperties() != null) schema.getProperties().values().forEach(p -> collect(p, all, seen));
            collect(schema.getItems(), all, seen);
            if (schema.getAdditionalProperties() instanceof Schema<?> values) collect(values, all, seen);
            for (var group : Arrays.asList(schema.getAllOf(), schema.getOneOf(), schema.getAnyOf()))
                if (group != null) group.forEach(member -> collect(member, all, seen));
        }
    }

    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie").asCompatibleSubstituteFor("postgres"));

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry p) {
        p.add("spring.datasource.url", postgres::getJdbcUrl);
        p.add("spring.datasource.username", postgres::getUsername);
        p.add("spring.datasource.password", postgres::getPassword);
    }

    @Autowired
    TestRestTemplate http;

    @Test
    void committedSpecMatchesTheControllers() throws Exception {
        var response = http.getForEntity("/api/v1/openapi", String.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        String actual = canonical(response.getBody());

        if (Boolean.getBoolean("api.contract.update")) {
            Files.createDirectories(SPEC.getParent());
            Files.writeString(SPEC, actual, StandardCharsets.UTF_8);
            return;
        }
        assertThat(Files.exists(SPEC))
                .as("Missing %s; generate it with -Dapi.contract.update=true", SPEC.normalize())
                .isTrue();
        assertThat(Files.readString(SPEC, StandardCharsets.UTF_8))
                .as("api/openapi.json is out of date with the controllers. If the change is intended, run "
                        + "./mvnw verify -Pintegration -Dit.test=ApiContractIT -Dapi.contract.update=true "
                        + "and then pnpm api:types in frontend/.")
                .isEqualTo(actual);
    }

    /** Stable bytes: no random-port servers entry, sorted keys, two-space indent, final newline. */
    static String canonical(String spec) {
        ObjectMapper mapper = JsonMapper.builder()
                .enable(SerializationFeature.INDENT_OUTPUT)
                .enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS)
                .build();
        JsonNode tree = mapper.readTree(spec);
        ((ObjectNode) tree).remove("servers");
        Object sorted = mapper.convertValue(tree, Object.class);
        return mapper.writeValueAsString(sorted).replace("\r\n", "\n") + "\n";
    }
}
