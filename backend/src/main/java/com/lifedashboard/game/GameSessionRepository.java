package com.lifedashboard.game;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.domain.Pageable;
import org.springframework.data.repository.query.Param;
import java.time.Instant;
import java.util.*;

public interface GameSessionRepository extends JpaRepository<GameSession, Long> {
    String LIBRARY_ENTRY = "libraryEntry";
    String USER_CONTENT = "libraryEntry.userContent";
    String CONTENT = "libraryEntry.userContent.content";
    String ACHIEVEMENT_GROUP = "achievementGroup";

    @EntityGraph(attributePaths = {LIBRARY_ENTRY, USER_CONTENT, CONTENT, ACHIEVEMENT_GROUP})
    List<GameSession> findAllByLibraryEntryUserContentUserIdOrderByStartedAtDesc(Long userId);
    @EntityGraph(attributePaths = {LIBRARY_ENTRY, USER_CONTENT, CONTENT, ACHIEVEMENT_GROUP})
    List<GameSession> findAllByLibraryEntryUserContentUserIdAndStartedAtGreaterThanEqualOrderByStartedAtDesc(
            Long userId, Instant from);
    @EntityGraph(attributePaths = {LIBRARY_ENTRY, USER_CONTENT, CONTENT, ACHIEVEMENT_GROUP})
    List<GameSession> findAllByLibraryEntryUserContentUserIdAndStartedAtLessThanOrderByStartedAtDesc(
            Long userId, Instant to);
    @EntityGraph(attributePaths = {LIBRARY_ENTRY, USER_CONTENT, CONTENT, ACHIEVEMENT_GROUP})
    List<GameSession> findAllByLibraryEntryUserContentUserIdAndStartedAtGreaterThanEqualAndStartedAtLessThanOrderByStartedAtDesc(
            Long userId, Instant from, Instant to);
    @EntityGraph(attributePaths = {LIBRARY_ENTRY, USER_CONTENT, CONTENT, ACHIEVEMENT_GROUP})
    List<GameSession> findAllByLibraryEntryUserContentUserIdOrderByStartedAtDescIdDesc(Long userId, Pageable page);
    @EntityGraph(attributePaths = {LIBRARY_ENTRY, USER_CONTENT, CONTENT, ACHIEVEMENT_GROUP})
    List<GameSession> findAllByLibraryEntryUserContentUserIdAndLibraryEntryUserContentContentIdOrderByStartedAtDescIdDesc(
            Long userId, Long contentId);
    @EntityGraph(attributePaths = {LIBRARY_ENTRY, USER_CONTENT, CONTENT, ACHIEVEMENT_GROUP,
            "libraryEntry.platform", "libraryEntry.source"})
    Optional<GameSession> findByIdAndLibraryEntryUserContentUserId(Long id, Long userId);

    @Query("select coalesce(sum(s.durationMinutes), 0) from GameSession s where s.libraryEntry.userContent.user.id = :userId")
    long totalMinutesForUser(@Param("userId") Long userId);
    @Query("select coalesce(sum(s.durationMinutes), 0) from GameSession s where s.libraryEntry.id=:libraryId " +
            "and s.libraryEntry.userContent.user.id=:userId")
    long totalMinutes(@Param("libraryId") Long libraryId, @Param("userId") Long userId);
}
