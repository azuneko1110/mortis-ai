package com.mortisai.character;

import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface CharacterRepository extends JpaRepository<Character, UUID> {
    Optional<Character> findByIdAndOwnerId(UUID id, UUID ownerId);

    boolean existsByIdAndOwnerId(UUID id, UUID ownerId);

    List<Character> findAllByOwnerIdOrderByCreatedAtDescIdDesc(UUID ownerId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select c from Character c where c.id = :id and c.ownerId = :ownerId")
    Optional<Character> findLockedByIdAndOwnerId(@Param("id") UUID id, @Param("ownerId") UUID ownerId);
}
