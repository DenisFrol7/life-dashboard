package com.lifedashboard.content;

import com.lifedashboard.content.dto.LibraryProfileResponse;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.util.*;

public interface UserContentRepository extends JpaRepository<UserContent, Long> {
    Optional<UserContent> findByUserIdAndContentId(Long userId, Long contentId);
    @Query("""
            select new com.lifedashboard.content.dto.LibraryProfileResponse(
                u.id, u.status, u.rating, u.favorite, u.startedAt, u.completedAt, u.personalNote)
            from UserContent u
            where u.user.id = :userId and u.content.id = :contentId
            """)
    Optional<LibraryProfileResponse> findProfile(@Param("userId") Long userId, @Param("contentId") Long contentId);
    @EntityGraph(attributePaths = "content")
    List<UserContent> findAllByUserIdOrderByIdDesc(Long userId);
    List<UserContent> findAllByUserIdAndStatusOrderByIdDesc(Long userId, UserContentStatus status);
    List<UserContent> findAllByContentId(Long contentId);
}
