package com.mortisai.portrait;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.mortisai.common.exception.ApiExceptionHandler;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(PortraitController.class)
@Import({
    ApiExceptionHandler.class,
    com.mortisai.security.SecurityConfiguration.class,
    com.mortisai.security.MvcIdentityConfiguration.class
})
class PortraitMvcTest {
    @Autowired
    MockMvc mvc;

    @MockitoBean
    PortraitService service;

    final UUID c = UUID.randomUUID();
    final String base = "/api/v1/characters/" + c;

    @Test
    void imagesHaveVerifiedTypeNosniffAndRevalidatingCache() throws Exception {
        String etag = "\"avatar-revision\"";
        when(service.content(c, "DEFAULT", true, null))
                .thenReturn(new PortraitService.Content(etag, new byte[] {1, 2, 3}));
        when(service.content(c, "DEFAULT", true, etag)).thenReturn(new PortraitService.Content(etag, null));
        mvc.perform(get(base + "/portraits/DEFAULT?variant=avatar"))
                .andExpect(status().isOk())
                .andExpect(content().contentType("image/png"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("Cache-Control", "no-cache, must-revalidate, private"))
                .andExpect(header().stringValues("Vary", org.hamcrest.Matchers.hasItem("Cookie")))
                .andExpect(header().string("ETag", etag));
        mvc.perform(get(base + "/portraits/DEFAULT?variant=avatar").header("If-None-Match", etag))
                .andExpect(status().isNotModified())
                .andExpect(content().bytes(new byte[0]));
    }

    @Test
    void invalidSettingsAndStorageErrorsExposeSafeProblems() throws Exception {
        mvc.perform(put(base + "/portrait-settings")
                        .contentType("application/json")
                        .content("{}"))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(service);
        when(service.content(c, "DEFAULT", false, null)).thenThrow(new PortraitStorageException());
        mvc.perform(get(base + "/portraits/DEFAULT"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("portrait_storage_unavailable"));
    }

    @Test
    void multipartUploadsHaveNoStoragePathsInMetadata() throws Exception {
        var metadata = new Portraits.Metadata(
                UUID.randomUUID(), c, "DEFAULT", "test.png", "image/png", 3, 1, 1, Instant.EPOCH, Instant.EPOCH);
        when(service.upload(eq(c), eq("DEFAULT"), any())).thenReturn(metadata);
        mvc.perform(multipart(base + "/portraits/DEFAULT").file("file", new byte[] {1, 2, 3}))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.storageKey").doesNotExist())
                .andExpect(jsonPath("$.contentType").value("image/png"));
    }
}
