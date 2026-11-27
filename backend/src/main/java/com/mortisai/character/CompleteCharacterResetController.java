package com.mortisai.character;

import com.mortisai.characterstate.CharacterState.Versions;
import jakarta.validation.Valid;
import java.util.UUID;
import java.util.List;
import org.springframework.web.bind.annotation.*;

@RestController
public class CompleteCharacterResetController {
    private final CompleteCharacterReset reset;

    public CompleteCharacterResetController(CompleteCharacterReset reset) {
        this.reset = reset;
    }

    @PostMapping("/api/v1/characters/{id}/reset")
    public List<UUID> reset(@PathVariable UUID id, @Valid @RequestBody Versions expected) {
        return reset.reset(id, expected);
    }
}
