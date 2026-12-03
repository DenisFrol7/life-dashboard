package com.lifedashboard.game;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;

public interface XboxAchievementRepository extends JpaRepository<XboxAchievement, Long> {
    List<XboxAchievement> findAllByProgressId(Long progressId);

    interface ProgressSummary {
        Long getProgressId();
        long getTotalAchievements();
        long getUnlockedAchievements();
        long getEarnedGamerscore();
    }

    @Query("""
            select a.progress.id as progressId, count(a) as totalAchievements,
                   sum(case when a.unlocked = true then 1 else 0 end) as unlockedAchievements,
                   sum(case when a.unlocked = true then a.gamerscore else 0 end) as earnedGamerscore
            from XboxAchievement a
            where a.progress.libraryEntry.userContent.user.id = :userId
            group by a.progress.id
            """)
    List<ProgressSummary> findProgressSummariesByUserId(@Param("userId") Long userId);
}
