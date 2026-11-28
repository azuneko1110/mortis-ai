package com.mortisai.character;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface CharacterRepository extends JpaRepository<Character, UUID> {
    java.util.Optional<Character> findByIdAndOwnerId(UUID id, UUID ownerId);

    boolean existsByIdAndOwnerId(UUID id, UUID ownerId);

    List<Character> findAllByOwnerIdOrderByCreatedAtDescIdDesc(UUID ownerId);

    List<Character> findAllByOrderByCreatedAtDescIdDesc();
}
