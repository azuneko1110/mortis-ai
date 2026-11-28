package com.mortisai.legacyimport;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.Map;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.ObjectMapper;

@RestController
@RequestMapping("/api/v1/imports/legacy")
public class LegacyImportController {
    public static final int MAX_BYTES = 2 * 1024 * 1024;
    private final LegacyImportService service;
    private final ObjectMapper json;

    public LegacyImportController(LegacyImportService service, ObjectMapper json) {
        this.service = service;
        this.json = json;
    }

    @PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ImportReceipt> importSnapshot(HttpServletRequest request) throws IOException {
        byte[] bytes = request.getInputStream().readNBytes(MAX_BYTES + 1);
        if (bytes.length > MAX_BYTES)
            throw new LegacyImportException(HttpStatus.CONTENT_TOO_LARGE, Map.of("snapshot", "exceeds 2 MiB"));
        LegacySnapshot snapshot;
        try {
            snapshot = json.readValue(bytes, LegacySnapshot.class);
        } catch (RuntimeException error) {
            throw new LegacyImportException(Map.of("snapshot", "must be supported version-1 JSON"));
        }
        var receipt = service.importSnapshot(snapshot);
        return ResponseEntity.status(receipt.replayed() ? HttpStatus.OK : HttpStatus.CREATED)
                .body(receipt);
    }
}
