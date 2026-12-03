package com.lifedashboard.game;

import com.lifedashboard.content.ContentItem;
import com.lifedashboard.content.UserContent;
import com.lifedashboard.game.dto.XboxBulkSyncResponse;
import com.lifedashboard.game.dto.XboxProgressResponse;
import com.lifedashboard.game.dto.XboxProgressSyncResponse;
import com.lifedashboard.game.openxbl.OpenXblClient;
import com.lifedashboard.game.openxbl.OpenXblTitle;
import com.lifedashboard.game.openxbl.OpenXblTitleHistory;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class XboxBulkProgressServiceTests {
    @Mock OpenXblClient openXbl;
    @Mock UserGameRepository games;
    @Mock GameSessionRepository sessions;
    @Mock XboxGameProgressRepository progress;
    @Mock XboxAchievementRepository achievements;
    @Mock XboxProgressSyncService progressSync;
    @Mock GamePlaythroughService playthroughs;

    @Test
    void updatesOnlyChangedLinkedCopiesWithOneSharedHistory() {
        Instant playedAt = Instant.parse("2026-09-03T12:00:00Z");
        OpenXblTitle changedTitle = title(101L, "Changed", playedAt);
        OpenXblTitle currentTitle = title(202L, "Current", playedAt);
        OpenXblTitleHistory history = new OpenXblTitleHistory("xuid",
                List.of(changedTitle, currentTitle));
        UserGame changed = copy(1L, 101L, "Changed");
        UserGame current = copy(2L, 202L, "Current");
        UserGame missing = copy(3L, 303L, "Missing");
        when(changed.getLegacyPlaytimeMinutes()).thenReturn(100L);
        when(current.getLegacyPlaytimeMinutes()).thenReturn(200L);
        UserGame unlinked = org.mockito.Mockito.mock(UserGame.class);
        when(unlinked.getXboxTitleId()).thenReturn(null);
        XboxGameProgress oldProgress = stored(changed,
                Instant.parse("2026-09-02T12:00:00Z"));
        XboxGameProgress currentProgress = stored(current,
                Instant.parse("2026-09-04T12:00:00Z"));
        when(currentProgress.getId()).thenReturn(12L);
        when(currentProgress.getUnlockedAchievements()).thenReturn(8);
        when(currentProgress.getTotalAchievements()).thenReturn(10);
        when(currentProgress.getEarnedGamerscore()).thenReturn(800);
        when(currentProgress.getTotalGamerscore()).thenReturn(1000);
        XboxProgressResponse synchronizedProgress = new XboxProgressResponse(
                11L, 1L, 10, 5, 50.0, 1000, 500, 50.0, null,
                Instant.parse("2026-09-04T13:00:00Z"),
                XboxAchievementDetailsStatus.AVAILABLE);

        when(openXbl.titleHistory()).thenReturn(history);
        when(openXbl.playtimeMinutes("xuid", List.of(101L, 202L, 303L)))
                .thenReturn(Map.of(101L, 180L, 202L, 150L));
        when(sessions.totalMinutes(1L, 1L)).thenReturn(30L);
        when(games.updateXboxPlaytime(1L, 1L, 150L)).thenReturn(1);
        when(games.updateXboxPlaytime(2L, 1L, 150L)).thenReturn(1);
        when(playthroughs.fillXboxAchievementPlaytime(1L, 180L, false)).thenReturn(true);
        when(games.findXboxCopies(1L)).thenReturn(
                List.of(changed, current, missing, unlinked));
        when(progress.findAllByUserId(1L)).thenReturn(
                List.of(oldProgress, currentProgress));
        when(achievements.findProgressSummariesByUserId(1L))
                .thenReturn(List.of(details(12L, 10, 8, 800)));
        when(progressSync.sync(1L, history)).thenReturn(new XboxProgressSyncResponse(
                101L, "Changed", true, false, null, false, synchronizedProgress));

        XboxBulkSyncResponse result = service().syncLinked();

        assertEquals(4, result.totalXboxCopies());
        assertEquals(3, result.linkedCopies());
        assertEquals(1, result.updated());
        assertEquals(1, result.upToDate());
        assertEquals(1, result.skippedUnlinked());
        assertEquals(1, result.failed());
        assertEquals(2, result.playtimeUpdated());
        assertEquals(1, result.playtimeUnavailable());
        assertEquals(1, result.playthroughPlaytimeUpdated());
        assertFalse(result.playtimeSyncFailed());
        assertEquals(3, result.games().size());
        verify(openXbl, times(2)).titleHistory();
        verify(progressSync).sync(1L, history);
        verify(progressSync, never()).sync(2L, history);
        verify(progressSync, never()).sync(3L, history);
        verify(games).updateXboxPlaytime(1L, 1L, 150L);
        verify(games).updateXboxPlaytime(2L, 1L, 150L);
    }

    @Test
    void retriesAndMergesIncompleteTitleHistory() {
        Instant playedAt = Instant.parse("2026-09-03T12:00:00Z");
        OpenXblTitle firstTitle = title(101L, "First", playedAt);
        OpenXblTitle omittedTitle = title(202L, "Omitted", playedAt);
        OpenXblTitleHistory incomplete = new OpenXblTitleHistory("xuid", List.of(firstTitle));
        OpenXblTitleHistory complete = new OpenXblTitleHistory("xuid", List.of(firstTitle, omittedTitle));
        UserGame first = copy(1L, 101L, "First");
        UserGame omitted = copy(2L, 202L, "Omitted");
        XboxGameProgress firstProgress = stored(first, Instant.parse("2026-09-04T12:00:00Z"));
        XboxGameProgress omittedProgress = stored(omitted, Instant.parse("2026-09-04T12:00:00Z"));
        when(firstProgress.getId()).thenReturn(11L);
        when(omittedProgress.getId()).thenReturn(12L);
        when(firstProgress.getUnlockedAchievements()).thenReturn(5);
        when(firstProgress.getTotalAchievements()).thenReturn(10);
        when(firstProgress.getEarnedGamerscore()).thenReturn(500);
        when(firstProgress.getTotalGamerscore()).thenReturn(1000);
        when(omittedProgress.getUnlockedAchievements()).thenReturn(5);
        when(omittedProgress.getTotalAchievements()).thenReturn(10);
        when(omittedProgress.getEarnedGamerscore()).thenReturn(500);
        when(omittedProgress.getTotalGamerscore()).thenReturn(1000);
        when(achievements.findProgressSummariesByUserId(1L))
                .thenReturn(List.of(details(11L, 10, 5, 500), details(12L, 10, 5, 500)));
        when(openXbl.titleHistory()).thenReturn(incomplete, complete);
        when(openXbl.playtimeMinutes("xuid", List.of(101L, 202L))).thenReturn(Map.of());
        when(games.findXboxCopies(1L)).thenReturn(List.of(first, omitted));
        when(progress.findAllByUserId(1L)).thenReturn(List.of(firstProgress, omittedProgress));

        XboxBulkSyncResponse result = service().syncLinked();

        assertEquals(0, result.failed());
        assertEquals(2, result.upToDate());
        verify(openXbl, times(2)).titleHistory();
    }

    @Test
    void refreshesCurrentModernCopyWhenDetailedAchievementsAreMissing() {
        Instant playedAt = Instant.parse("2026-09-03T12:00:00Z");
        OpenXblTitle title = title(202L, "Current", playedAt);
        OpenXblTitleHistory history = new OpenXblTitleHistory("xuid", List.of(title));
        UserGame current = copy(2L, 202L, "Current");
        XboxGameProgress currentProgress = stored(current,
                Instant.parse("2026-09-04T12:00:00Z"));
        when(currentProgress.getId()).thenReturn(12L);
        when(currentProgress.getUnlockedAchievements()).thenReturn(5);
        when(currentProgress.getTotalAchievements()).thenReturn(10);
        when(currentProgress.getEarnedGamerscore()).thenReturn(500);
        when(currentProgress.getTotalGamerscore()).thenReturn(1000);
        XboxProgressResponse synchronizedProgress = new XboxProgressResponse(
                12L, 2L, 10, 8, 80.0, 1000, 800, 80.0, null,
                Instant.parse("2026-09-04T13:00:00Z"),
                XboxAchievementDetailsStatus.AVAILABLE);

        when(openXbl.titleHistory()).thenReturn(history);
        when(openXbl.playtimeMinutes("xuid", List.of(202L))).thenReturn(Map.of());
        when(games.findXboxCopies(1L)).thenReturn(List.of(current));
        when(progress.findAllByUserId(1L)).thenReturn(List.of(currentProgress));
        when(progressSync.sync(2L, history)).thenReturn(new XboxProgressSyncResponse(
                202L, "Current", true, false, null, false, synchronizedProgress));

        XboxBulkSyncResponse result = service().syncLinked();

        assertEquals(1, result.updated());
        assertEquals(0, result.upToDate());
        verify(progressSync).sync(2L, history);
    }

    @Test
    void refreshesWhenAchievementsIncreaseWithoutNewLastPlayedDate() {
        assertRefreshesWhenSummaryIncreases(6, 500, 10, 1000);
    }

    @Test
    void refreshesWhenGamerscoreIncreasesWithoutNewLastPlayedDate() {
        assertRefreshesWhenSummaryIncreases(5, 550, 10, 1000);
    }

    @Test
    void refreshesWhenTotalAchievementsIncreaseWithoutNewLastPlayedDate() {
        assertRefreshesWhenSummaryIncreases(5, 500, 11, 1100);
    }

    @ParameterizedTest
    @CsvSource({"10, 5, 500", "9, 8, 800", "10, 8, 750", "10, 0, 0"})
    void refreshesWhenSummaryIsCurrentButAchievementListIsStale(
            long totalDetails, long unlockedDetails, long earnedDetails) {
        OpenXblTitle title = new OpenXblTitle(202L, "Current summary", List.of("XboxSeries"),
                8, 10, 800, 1000, 2, Instant.parse("2026-09-03T12:00:00Z"));
        OpenXblTitleHistory history = new OpenXblTitleHistory("xuid", List.of(title));
        UserGame copy = copy(2L, 202L, "Current summary");
        XboxGameProgress stored = stored(copy, Instant.parse("2026-09-04T12:00:00Z"));
        when(stored.getId()).thenReturn(12L);
        when(stored.getUnlockedAchievements()).thenReturn(8);
        when(stored.getTotalAchievements()).thenReturn(10);
        when(stored.getEarnedGamerscore()).thenReturn(800);
        when(stored.getTotalGamerscore()).thenReturn(1000);
        when(achievements.findProgressSummariesByUserId(1L))
                .thenReturn(List.of(details(12L, totalDetails, unlockedDetails, earnedDetails)));
        when(openXbl.titleHistory()).thenReturn(history);
        when(openXbl.playtimeMinutes("xuid", List.of(202L))).thenReturn(Map.of());
        when(games.findXboxCopies(1L)).thenReturn(List.of(copy));
        when(progress.findAllByUserId(1L)).thenReturn(List.of(stored));
        XboxProgressResponse refreshed = new XboxProgressResponse(
                12L, 2L, 10, 8, 80.0, 1000, 800, 80.0, null,
                Instant.parse("2026-09-04T13:00:00Z"), XboxAchievementDetailsStatus.AVAILABLE);
        when(progressSync.sync(2L, history)).thenReturn(new XboxProgressSyncResponse(
                202L, title.name(), true, false, null, false, refreshed));

        XboxBulkSyncResponse result = service().syncLinked();

        assertEquals(1, result.updated());
        assertEquals(0, result.upToDate());
        verify(progressSync).sync(2L, history);
    }

    @Test
    void doesNotRefreshOnlyBecauseManualDlcMakesLocalTotalsHigher() {
        Instant playedAt = Instant.parse("2026-09-03T12:00:00Z");
        OpenXblTitle title = title(202L, "With DLC", playedAt);
        OpenXblTitleHistory history = new OpenXblTitleHistory("xuid", List.of(title));
        UserGame copy = copy(2L, 202L, "With DLC");
        XboxGameProgress stored = stored(copy, Instant.parse("2026-09-04T12:00:00Z"));
        when(stored.getId()).thenReturn(12L);
        when(stored.getUnlockedAchievements()).thenReturn(8);
        when(stored.getTotalAchievements()).thenReturn(20);
        when(stored.getEarnedGamerscore()).thenReturn(800);
        when(stored.getTotalGamerscore()).thenReturn(2000);
        when(openXbl.titleHistory()).thenReturn(history);
        when(openXbl.playtimeMinutes("xuid", List.of(202L))).thenReturn(Map.of());
        when(games.findXboxCopies(1L)).thenReturn(List.of(copy));
        when(progress.findAllByUserId(1L)).thenReturn(List.of(stored));
        when(achievements.findProgressSummariesByUserId(1L))
                .thenReturn(List.of(details(12L, 10, 5, 500)));

        XboxBulkSyncResponse result = service().syncLinked();

        assertEquals(1, result.upToDate());
        verify(progressSync, never()).sync(2L, history);
    }

    @Test
    void appliesSharedTitlePlaytimeToOnlyOneLibraryCopy() {
        Instant playedAt = Instant.parse("2026-09-03T12:00:00Z");
        OpenXblTitle title = title(404L, "Play Anywhere", playedAt);
        OpenXblTitleHistory history = new OpenXblTitleHistory("xuid", List.of(title));
        UserGame xboxCopy = copy(4L, 404L, "Play Anywhere");
        UserGame pcCopy = copy(5L, 404L, "Play Anywhere");
        XboxGameProgress xboxProgress = stored(xboxCopy,
                Instant.parse("2026-09-04T12:00:00Z"));
        XboxGameProgress pcProgress = stored(pcCopy,
                Instant.parse("2026-09-04T12:00:00Z"));
        when(xboxProgress.getId()).thenReturn(14L);
        when(pcProgress.getId()).thenReturn(15L);
        when(xboxProgress.getUnlockedAchievements()).thenReturn(5);
        when(xboxProgress.getTotalAchievements()).thenReturn(10);
        when(xboxProgress.getEarnedGamerscore()).thenReturn(500);
        when(xboxProgress.getTotalGamerscore()).thenReturn(1000);
        when(pcProgress.getUnlockedAchievements()).thenReturn(5);
        when(pcProgress.getTotalAchievements()).thenReturn(10);
        when(pcProgress.getEarnedGamerscore()).thenReturn(500);
        when(pcProgress.getTotalGamerscore()).thenReturn(1000);
        when(achievements.findProgressSummariesByUserId(1L))
                .thenReturn(List.of(details(14L, 10, 5, 500), details(15L, 10, 5, 500)));
        when(openXbl.titleHistory()).thenReturn(history);
        when(openXbl.playtimeMinutes("xuid", List.of(404L))).thenReturn(Map.of(404L, 120L));
        when(games.findXboxCopies(1L)).thenReturn(List.of(xboxCopy, pcCopy));
        when(progress.findAllByUserId(1L)).thenReturn(List.of(xboxProgress, pcProgress));
        when(games.updateXboxPlaytime(4L, 1L, 120L)).thenReturn(1);

        XboxBulkSyncResponse result = service().syncLinked();

        assertEquals(1, result.playtimeUpdated());
        verify(games).updateXboxPlaytime(4L, 1L, 120L);
        verify(games, never()).updateXboxPlaytime(5L, 1L, 120L);
        verify(sessions, never()).totalMinutes(5L, 1L);
    }

    private void assertRefreshesWhenSummaryIncreases(int unlockedAchievements,
            int earnedGamerscore, int totalAchievements, int totalGamerscore) {
        Instant playedAt = Instant.parse("2026-09-03T12:00:00Z");
        OpenXblTitle title = new OpenXblTitle(202L, "Changed", List.of("XboxSeries"),
                unlockedAchievements, totalAchievements, earnedGamerscore,
                totalGamerscore, 2, playedAt);
        OpenXblTitleHistory history = new OpenXblTitleHistory("xuid", List.of(title));
        UserGame copy = copy(2L, 202L, "Changed");
        XboxGameProgress stored = stored(copy, Instant.parse("2026-09-04T12:00:00Z"));
        when(stored.getUnlockedAchievements()).thenReturn(5);
        lenient().when(stored.getTotalAchievements()).thenReturn(10);
        lenient().when(stored.getEarnedGamerscore()).thenReturn(500);
        lenient().when(stored.getTotalGamerscore()).thenReturn(1000);
        XboxProgressResponse refreshed = new XboxProgressResponse(
                12L, 2L, totalAchievements, unlockedAchievements, 50.0,
                totalGamerscore, earnedGamerscore, 50.0, null,
                Instant.parse("2026-09-04T13:00:00Z"),
                XboxAchievementDetailsStatus.AVAILABLE);
        when(openXbl.titleHistory()).thenReturn(history);
        when(openXbl.playtimeMinutes("xuid", List.of(202L))).thenReturn(Map.of());
        when(games.findXboxCopies(1L)).thenReturn(List.of(copy));
        when(progress.findAllByUserId(1L)).thenReturn(List.of(stored));
        when(progressSync.sync(2L, history)).thenReturn(new XboxProgressSyncResponse(
                202L, "Changed", true, false, null, false, refreshed));

        XboxBulkSyncResponse result = service().syncLinked();

        assertEquals(1, result.updated());
        assertEquals(0, result.upToDate());
        verify(progressSync).sync(2L, history);
    }

    private XboxBulkProgressService service() {
        return new XboxBulkProgressService(openXbl, games, sessions, progress, achievements,
                progressSync, playthroughs, 1L);
    }

    private XboxAchievementRepository.ProgressSummary details(
            Long progressId, long total, long unlocked, long gamerscore) {
        return new XboxAchievementRepository.ProgressSummary() {
            public Long getProgressId() { return progressId; }
            public long getTotalAchievements() { return total; }
            public long getUnlockedAchievements() { return unlocked; }
            public long getEarnedGamerscore() { return gamerscore; }
        };
    }

    private OpenXblTitle title(long id, String name, Instant playedAt) {
        return new OpenXblTitle(id, name, List.of("XboxSeries"),
                5, 10, 500, 1000, 2, playedAt);
    }

    private UserGame copy(long id, Long xboxTitleId, String title) {
        UserGame copy = org.mockito.Mockito.mock(UserGame.class);
        UserContent userContent = org.mockito.Mockito.mock(UserContent.class);
        ContentItem content = org.mockito.Mockito.mock(ContentItem.class);
        when(copy.getId()).thenReturn(id);
        when(copy.getXboxTitleId()).thenReturn(xboxTitleId);
        when(copy.getUserContent()).thenReturn(userContent);
        when(userContent.getContent()).thenReturn(content);
        when(content.getTitle()).thenReturn(title);
        return copy;
    }

    private XboxGameProgress stored(UserGame copy, Instant updatedAt) {
        XboxGameProgress stored = org.mockito.Mockito.mock(XboxGameProgress.class);
        when(stored.getLibraryEntry()).thenReturn(copy);
        when(stored.getLastUpdatedAt()).thenReturn(updatedAt);
        return stored;
    }
}
