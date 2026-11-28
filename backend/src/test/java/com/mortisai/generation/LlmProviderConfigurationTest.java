package com.mortisai.generation;

import static org.assertj.core.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

class LlmProviderConfigurationTest {
    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withUserConfiguration(LlmProviderConfiguration.class, LlmSettings.class, XaiSettings.class)
            .withBean(
                    com.mortisai.security.AccountSessions.class,
                    () -> org.mockito.Mockito.mock(com.mortisai.security.AccountSessions.class))
            .withBean(ObjectMapper.class, () -> JsonMapper.builder().build());

    @Test
    void defaultsToOpenAiWithoutRequiringXaiCredentials() {
        runner.withPropertyValues("mortis.openai.api-key=openai-test", "mortis.xai.base-url=not-a-url")
                .run(context -> {
                    assertThat(context).hasNotFailed().hasSingleBean(LlmProvider.class);
                    var provider = context.getBean(LlmProvider.class);
                    assertThat(provider).isInstanceOf(com.mortisai.security.AuthorizedLlmProvider.class);
                    provider.checkConfiguration();
                    assertThat(provider.timeoutSeconds()).isEqualTo(60);
                });
    }

    @Test
    void selectsXaiWithoutRequiringOpenAiCredentials() {
        runner.withPropertyValues(
                        "mortis.llm.provider=xai",
                        "mortis.xai.api-key=xai-test",
                        "mortis.openai.base-url=not-a-url",
                        "mortis.xai.timeout-seconds=90")
                .run(context -> {
                    assertThat(context).hasNotFailed().hasSingleBean(LlmProvider.class);
                    var provider = context.getBean(LlmProvider.class);
                    assertThat(provider).isInstanceOf(com.mortisai.security.AuthorizedLlmProvider.class);
                    provider.checkConfiguration();
                    assertThat(provider.timeoutSeconds()).isEqualTo(90);
                });
    }

    @Test
    void missingSelectedKeyFailsAtGenerationConfigurationCheckWithoutFallback() {
        runner.withPropertyValues("mortis.llm.provider=xai", "mortis.openai.api-key=openai-test")
                .run(context -> {
                    assertThat(context).hasNotFailed();
                    var provider = context.getBean(LlmProvider.class);
                    assertThat(provider).isInstanceOf(com.mortisai.security.AuthorizedLlmProvider.class);
                    assertThatThrownBy(provider::checkConfiguration)
                            .isInstanceOfSatisfying(
                                    GenerationFailure.class,
                                    e -> assertThat(e.code()).isEqualTo("configuration"));
                });
    }

    @Test
    void unknownProviderFailsClearlyAtStartup() {
        runner.withPropertyValues("mortis.llm.provider=unsupported")
                .run(context -> assertThat(context.getStartupFailure())
                        .hasRootCauseMessage("Unsupported LLM_PROVIDER. Expected openai or xai."));
    }

    @Test
    void emptySelectedModelAndUnapprovedHostsAreRejected() {
        runner.withPropertyValues("mortis.llm.provider=xai", "mortis.xai.api-key=xai-test", "mortis.xai.model= ")
                .run(context -> assertThatThrownBy(context.getBean(LlmProvider.class)::checkConfiguration)
                        .isInstanceOf(GenerationFailure.class));
        runner.withPropertyValues(
                        "mortis.llm.provider=xai",
                        "mortis.xai.api-key=xai-test",
                        "mortis.xai.base-url=https://api.openai.com/v1")
                .run(context -> assertThatThrownBy(context.getBean(LlmProvider.class)::checkConfiguration)
                        .isInstanceOf(GenerationFailure.class));
    }
}
