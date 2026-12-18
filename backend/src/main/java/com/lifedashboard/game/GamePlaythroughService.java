package com.lifedashboard.game;

import org.jspecify.annotations.NonNull;
import com.lifedashboard.common.error.ResourceNotFoundException;
import com.lifedashboard.content.UserContentStatus;
import com.lifedashboard.game.dto.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

@Service
@Transactional(readOnly = true)
public class GamePlaythroughService {
    private final GamePlaythroughRepository playthroughs;
    private final GameSessionRepository sessions;
    private final UserGameRepository games;
    private final long userId;
    public GamePlaythroughService(GamePlaythroughRepository playthroughs, GameSessionRepository sessions,
            UserGameRepository games, @Value("${app.default-user-id}") long userId) {
        this.playthroughs = playthroughs; this.sessions = sessions; this.games = games; this.userId = userId;
    }
    public List<GamePlaythroughResponse> forGame(Long contentId) {
        return playthroughs.findAllByLibraryEntryUserContentUserIdAndLibraryEntryUserContentContentIdOrderByCompletedAtDescIdDesc(
                userId, contentId).stream().map(this::response).toList();
    }

    public List<GamePlaythroughResponse> getAll(Long libraryId) {
        findGame(libraryId);
        return playthroughs.findAllByLibraryEntryIdAndLibraryEntryUserContentUserIdOrderByPlaythroughNumberDesc(
                libraryId, userId).stream()
                .map((@NonNull GamePlaythrough playthrough) -> response(playthrough)).toList();
    }
    @Transactional
    public GamePlaythroughResponse create(Long libraryId, GamePlaythroughRequest request) {
        UserGame game = findGame(libraryId);
        Instant completedAt = request.completedAt() == null ? Instant.now() : request.completedAt();
        String note = request.note() == null || request.note().isBlank() ? null : request.note().trim();
        GamePlaythrough result = new GamePlaythrough(game, playthroughs.maxNumber(libraryId) + 1,
                completedAt, game.getLegacyPlaytimeMinutes() + sessions.totalMinutes(libraryId, userId), note);
        game.markCompleted(completedAt);
        return response(playthroughs.save(result));
    }
    @Transactional
    public GamePlaythroughResponse update(Long id, GamePlaythroughRequest request) {
        GamePlaythrough item = findPlaythrough(id);
        Instant completedAt = request.completedAt() == null ? item.getCompletedAt() : request.completedAt();
        String note = request.note() == null || request.note().isBlank() ? null : request.note().trim();
        UserGame game = item.getLibraryEntry();
        // Only a correction to the copy's current completion may update its dates.
        boolean updateCopyCompletion = game.getStatus() == UserContentStatus.COMPLETED
                && item.getCompletedAt().equals(game.getCompletedAt())
                && !completedAt.equals(item.getCompletedAt())
                && item.getPlaythroughNumber() == playthroughs.maxNumber(game.getId());
        item.update(completedAt, note);
        if (updateCopyCompletion) game.markCompleted(completedAt);
        return response(item);
    }
    @Transactional
    public boolean recordSteamAchievementCompletion(UserGame game, Instant completedAt) {
        if (completedAt == null || playthroughs.existsByLibraryEntryId(game.getId())) return false;
        GamePlaythrough result = new GamePlaythrough(game, playthroughs.maxNumber(game.getId()) + 1,
                completedAt, game.getLegacyPlaytimeMinutes() + sessions.totalMinutes(game.getId(), userId),
                GamePlaythroughSource.STEAM_ACHIEVEMENTS, null);
        playthroughs.save(result);
        game.markCompleted(completedAt);
        return true;
    }
    @Transactional
    public boolean recordXboxAchievementCompletion(UserGame game, Instant completedAt) {
        if (completedAt == null || playthroughs.existsByLibraryEntryId(game.getId())) return false;
        GamePlaythrough result = new GamePlaythrough(game, playthroughs.maxNumber(game.getId()) + 1,
                completedAt, game.getLegacyPlaytimeMinutes() + sessions.totalMinutes(game.getId(), userId),
                GamePlaythroughSource.XBOX_ACHIEVEMENTS, null);
        playthroughs.save(result);
        game.markCompleted(completedAt);
        return true;
    }
    @Transactional
    public boolean fillXboxAchievementPlaytime(Long libraryId, long playtimeMinutes,
            boolean allowManualCompletion) {
        if (playtimeMinutes <= 0) return false;
        Optional<GamePlaythrough> automatic = playthroughs
                .findFirstByLibraryEntryIdAndCompletionSourceOrderByPlaythroughNumberDesc(
                        libraryId, GamePlaythroughSource.XBOX_ACHIEVEMENTS)
                .filter(item -> item.getPlaytimeMinutes() == 0);
        if (automatic.isPresent()) {
            automatic.get().updatePlaytimeMinutes(playtimeMinutes);
            return true;
        }
        if (!allowManualCompletion) return false;
        List<GamePlaythrough> history = playthroughs
                .findAllByLibraryEntryIdAndLibraryEntryUserContentUserIdOrderByPlaythroughNumberDesc(
                        libraryId, userId);
        if (history.size() != 1) return false;
        GamePlaythrough manual = history.getFirst();
        if (manual.getCompletionSource() != GamePlaythroughSource.MANUAL
                || manual.getPlaytimeMinutes() != 0) return false;
        manual.updatePlaytimeMinutes(playtimeMinutes);
        return true;
    }
    @Transactional public void delete(Long id) {
        playthroughs.delete(findPlaythrough(id));
    }
    private UserGame findGame(Long id) { return games.findByIdAndUserContentUserId(id, userId)
            .orElseThrow(() -> new ResourceNotFoundException("Копия игры с идентификатором " + id + " не найдена")); }
    private GamePlaythrough findPlaythrough(Long id) {
        return playthroughs.findByIdAndLibraryEntryUserContentUserId(id, userId)
                .orElseThrow(() -> new ResourceNotFoundException(
                        "Прохождение игры с идентификатором " + id + " не найдено"));
    }
    private GamePlaythroughResponse response(GamePlaythrough item) {
        return new GamePlaythroughResponse(item.getId(), item.getLibraryEntry().getId(),
                item.getPlaythroughNumber(), item.getCompletedAt(), item.getPlaytimeMinutes(),
                item.getCompletionSource(), item.getNote());
    }
}
