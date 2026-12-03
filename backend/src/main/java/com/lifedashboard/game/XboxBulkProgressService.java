package com.lifedashboard.game;

import com.lifedashboard.game.dto.XboxBulkSyncResponse;
import com.lifedashboard.game.dto.XboxBulkSyncResponse.GameResult;
import com.lifedashboard.game.dto.XboxBulkSyncResponse.Status;
import com.lifedashboard.game.dto.XboxProgressSyncResponse;
import com.lifedashboard.game.openxbl.OpenXblClient;
import com.lifedashboard.game.openxbl.OpenXblTitle;
import com.lifedashboard.game.openxbl.OpenXblTitleHistory;
import org.springframework.beans.factory.annotation.Value;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.LinkedHashSet;
import java.util.Set;

@Service
public class XboxBulkProgressService {
    private static final Logger log = LoggerFactory.getLogger(XboxBulkProgressService.class);
    private final OpenXblClient openXbl;
    private final UserGameRepository games;
    private final GameSessionRepository sessions;
    private final XboxGameProgressRepository progress;
    private final XboxAchievementRepository achievements;
    private final XboxProgressSyncService progressSync;
    private final GamePlaythroughService playthroughs;
    private final long userId;

    public XboxBulkProgressService(OpenXblClient openXbl, UserGameRepository games,
            GameSessionRepository sessions, XboxGameProgressRepository progress,
            XboxAchievementRepository achievements,
            XboxProgressSyncService progressSync,
            GamePlaythroughService playthroughs,
            @Value("${app.default-user-id}") long userId) {
        this.openXbl = openXbl;
        this.games = games;
        this.sessions = sessions;
        this.progress = progress;
        this.achievements = achievements;
        this.progressSync = progressSync;
        this.playthroughs = playthroughs;
        this.userId = userId;
    }

    public XboxBulkSyncResponse syncLinked() {
        List<UserGame> xboxCopies = games.findXboxCopies(userId);
        List<UserGame> linkedCopies = xboxCopies.stream()
                .filter(copy -> copy.getXboxTitleId() != null)
                .toList();
        List<Long> linkedTitleIds = new ArrayList<>(new LinkedHashSet<>(linkedCopies.stream()
                .map(UserGame::getXboxTitleId).toList()));
        OpenXblTitleHistory history = completeTitleHistory(linkedTitleIds);
        Map<Long, OpenXblTitle> titlesById = indexTitles(history);
        Map<Long, XboxGameProgress> progressByCopyId = new HashMap<>();
        for (XboxGameProgress stored : progress.findAllByUserId(userId)) {
            progressByCopyId.put(stored.getLibraryEntry().getId(), stored);
        }
        Map<Long, XboxAchievementRepository.ProgressSummary> detailsByProgressId = new HashMap<>();
        for (var details : achievements.findProgressSummariesByUserId(userId)) {
            detailsByProgressId.put(details.getProgressId(), details);
        }
        Map<Long, Long> playtimeByTitle = Map.of();
        boolean playtimeSyncFailed = false;
        try {
            playtimeByTitle = openXbl.playtimeMinutes(history.xuid(), linkedTitleIds);
        } catch (RuntimeException exception) {
            playtimeSyncFailed = true;
            log.warn("Xbox playtime sync skipped: {}", exception.getClass().getSimpleName());
        }
        int playtimeUpdated = 0;
        int playtimeUnavailable = 0;
        int playthroughPlaytimeUpdated = 0;
        Set<Long> playtimeAppliedTitleIds = new HashSet<>();
        for (UserGame copy : linkedCopies) {
            Long remoteMinutes = playtimeByTitle.get(copy.getXboxTitleId());
            boolean applyPlaytime = remoteMinutes != null
                    && playtimeAppliedTitleIds.add(copy.getXboxTitleId());
            if (remoteMinutes == null) {
                playtimeUnavailable++;
            } else if (applyPlaytime) {
                long trackedMinutes = sessions.totalMinutes(copy.getId(), userId);
                long legacyMinutes = Math.max(0, remoteMinutes - trackedMinutes);
                if (legacyMinutes != copy.getLegacyPlaytimeMinutes()) {
                    playtimeUpdated += games.updateXboxPlaytime(copy.getId(), userId, legacyMinutes);
                }
            }
            if (applyPlaytime
                    && playthroughs.fillXboxAchievementPlaytime(copy.getId(), remoteMinutes,
                            isAchievementCompletionKnown(titlesById.get(copy.getXboxTitleId()),
                                    progressByCopyId.get(copy.getId())))) {
                playthroughPlaytimeUpdated++;
            }
        }

        int updated = 0;
        int initialized = 0;
        int upToDate = 0;
        int failed = 0;
        int completionsRecorded = 0;
        List<GameResult> results = new ArrayList<>();
        for (UserGame copy : linkedCopies) {
            String title = copy.getUserContent().getContent().getTitle();
            OpenXblTitle xboxTitle = titlesById.get(copy.getXboxTitleId());
            XboxGameProgress stored = progressByCopyId.get(copy.getId());
            if (xboxTitle == null) {
                failed++;
                results.add(new GameResult(copy.getId(), copy.getXboxTitleId(), title,
                        Status.FAILED, null, null,
                        "Связанная игра не найдена в истории Xbox-профиля"));
                continue;
            }
            if (isUpToDate(stored, xboxTitle,
                    stored == null ? null : detailsByProgressId.get(stored.getId()))) {
                upToDate++;
                results.add(new GameResult(copy.getId(), copy.getXboxTitleId(), title,
                        Status.UP_TO_DATE, stored.getUnlockedAchievements(),
                        stored.getTotalAchievements(), null));
                continue;
            }
            try {
                XboxProgressSyncResponse synchronizedProgress = progressSync.sync(copy.getId(), history);
                if (stored == null) {
                    initialized++;
                } else {
                    updated++;
                }
                if (synchronizedProgress.completionRecorded()) completionsRecorded++;
                results.add(new GameResult(copy.getId(), copy.getXboxTitleId(), title,
                        stored == null ? Status.INITIALIZED : Status.UPDATED,
                        synchronizedProgress.progress().unlockedAchievements(),
                        synchronizedProgress.progress().totalAchievements(), null));
            } catch (RuntimeException exception) {
                failed++;
                results.add(new GameResult(copy.getId(), copy.getXboxTitleId(), title,
                        Status.FAILED, null, null, errorMessage(exception)));
            }
        }
        return new XboxBulkSyncResponse(xboxCopies.size(), linkedCopies.size(),
                updated, initialized, upToDate, xboxCopies.size() - linkedCopies.size(),
                failed, completionsRecorded, playtimeUpdated, playtimeUnavailable,
                playthroughPlaytimeUpdated, playtimeSyncFailed, List.copyOf(results));
    }

    private OpenXblTitleHistory completeTitleHistory(List<Long> linkedTitleIds) {
        OpenXblTitleHistory history = openXbl.titleHistory();
        Set<Long> returnedTitleIds = new HashSet<>();
        for (OpenXblTitle title : history.titles()) returnedTitleIds.add(title.titleId());
        long missing = linkedTitleIds.stream().filter(id -> !returnedTitleIds.contains(id)).count();
        if (missing == 0) return history;

        log.warn("OpenXBL title history omitted {} linked titles; retrying once", missing);
        OpenXblTitleHistory retry = openXbl.titleHistory();
        Map<Long, OpenXblTitle> merged = new java.util.LinkedHashMap<>();
        for (OpenXblTitle title : history.titles()) merged.put(title.titleId(), title);
        for (OpenXblTitle title : retry.titles()) merged.put(title.titleId(), title);
        return new OpenXblTitleHistory(retry.xuid(), List.copyOf(merged.values()));
    }

    private Map<Long, OpenXblTitle> indexTitles(OpenXblTitleHistory history) {
        Map<Long, OpenXblTitle> result = new HashMap<>();
        for (OpenXblTitle title : history.titles()) result.put(title.titleId(), title);
        return result;
    }

    private boolean isAchievementCompletionKnown(OpenXblTitle title, XboxGameProgress stored) {
        boolean completedInHistory = title != null && title.totalAchievements() > 0
                && title.currentAchievements() >= title.totalAchievements();
        boolean completedInDatabase = stored != null && stored.getTotalAchievements() > 0
                && stored.getUnlockedAchievements() >= stored.getTotalAchievements();
        return completedInHistory || completedInDatabase;
    }

    private boolean isUpToDate(XboxGameProgress stored, OpenXblTitle title,
            XboxAchievementRepository.ProgressSummary details) {
        if (stored == null || title.lastPlayedAt() == null
                || stored.getLastUpdatedAt().isBefore(title.lastPlayedAt())) {
            return false;
        }
        // Achievements can change without lastTimePlayed changing in title history.
        // Local totals may be higher because manually added DLC is included there,
        // so only a higher remote value proves that a refresh is needed.
        if (title.currentAchievements() > stored.getUnlockedAchievements()
                || title.currentGamerscore() > stored.getEarnedGamerscore()
                || title.totalAchievements() > stored.getTotalAchievements()
                || title.totalGamerscore() > stored.getTotalGamerscore()) {
            return false;
        }
        if (title.sourceVersion() <= 1) return true;
        // Summary counters can be updated independently of the achievement list.
        // Compare details with Xbox totals, since local totals may include manual DLC.
        return details != null
                && details.getTotalAchievements() >= title.totalAchievements()
                && details.getUnlockedAchievements() >= title.currentAchievements()
                && details.getEarnedGamerscore() >= title.currentGamerscore();
    }

    private String errorMessage(RuntimeException exception) {
        String message = exception.getMessage();
        return message == null || message.isBlank()
                ? "Не удалось обновить достижения" : message;
    }
}
