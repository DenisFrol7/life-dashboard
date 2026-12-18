package com.lifedashboard.content;

import com.lifedashboard.book.BookCatalogService;
import com.lifedashboard.content.dto.CatalogPage.Bounds;
import com.lifedashboard.game.GameCatalogService;
import com.lifedashboard.game.GameLibraryService;
import com.lifedashboard.game.GamePlaythroughService;
import com.lifedashboard.game.GameSessionService;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.function.Supplier;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@Transactional
class MediaCatalogPerformanceIntegrationTests {
    @Autowired JdbcClient jdbc;
    @Autowired EntityManagerFactory entityManagerFactory;
    @Autowired GameCatalogService games;
    @Autowired GameLibraryService gameLibrary;
    @Autowired GameSessionService gameSessions;
    @Autowired GamePlaythroughService playthroughs;
    @Autowired ContentService content;
    @Autowired MovieCatalogService movies;
    @Autowired SerialCatalogPageService serials;
    @Autowired AnimeService anime;
    @Autowired BookCatalogService books;

    private Statistics statistics;
    private boolean statisticsWereEnabled;

    @BeforeEach
    void enableStatistics() {
        statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        statisticsWereEnabled = statistics.isStatisticsEnabled();
        statistics.setStatisticsEnabled(true);
    }

    @AfterEach
    void restoreStatistics() {
        statistics.setStatisticsEnabled(statisticsWereEnabled);
    }

    @Test
    void gameSessionsFetchCopiesAndAchievementGroupsInOneQueryForEachDateFilter() {
        long first = item("Query test first game", null, "GAME", null);
        long second = item("Query test second game", null, "GAME", null);
        long otherUser = otherUser();
        var xbox = copy(profile(1L, first, "IN_PROGRESS"), "XBOX_SERIES", "XBOX_STORE", "IN_PROGRESS");
        var xboxDlc = copy(profile(1L, second, "PLANNED"), "XBOX_SERIES", "XBOX_STORE", "PLANNED");
        var foreign = copy(profile(otherUser, first, "COMPLETED"), "XBOX_SERIES", "XBOX_STORE", "COMPLETED");
        long group = group(xbox, "Game achievements");
        long dlc = group(xboxDlc, "Second game achievements");
        addSessions(xbox, group, 6);
        addSessions(xboxDlc, dlc, 1);
        addSessions(foreign, null, 2);

        var start = Instant.parse("2026-04-04T00:00:00Z");
        var end = start.plusSeconds(86400);
        assertEquals(7, sqlCount(1, () -> gameSessions.getAll(null, null)).size());
        assertEquals(7, sqlCount(1, () -> gameSessions.getAll(start, null)).size());
        assertEquals(7, sqlCount(1, () -> gameSessions.getAll(null, end)).size());
        assertEquals(7, sqlCount(1, () -> gameSessions.getAll(start, end)).size());
        var scoped = sqlCount(1, () -> gameSessions.forGame(first));
        assertEquals(6, scoped.size());
        assertTrue(scoped.stream().allMatch(row -> row.libraryEntryId() == xbox &&
                "Game achievements".equals(row.achievementGroupName())));
        var overview = sqlCount(2, gameSessions::overview);
        assertEquals(5, overview.recent().size());
        assertEquals(7 * 30, overview.totalMinutes());

        jdbc.sql("""
                insert into game_playthroughs(library_entry_id, playthrough_number, completed_at, playtime_minutes)
                values (:first, 1, now(), 90), (:second, 1, now(), 20), (:foreign, 1, now(), 50)
                """).param("first", xbox).param("second", xboxDlc).param("foreign", foreign).update();
        assertEquals(List.of(xbox), sqlCount(1, () -> playthroughs.forGame(first)).stream()
                .map(item -> item.libraryEntryId()).toList());
        assertEquals(List.of(xbox), sqlCount(1, () -> gameLibrary.forGame(first)).stream().map(item -> item.id()).toList());
    }

    @Test
    void gameCatalogPaginatesInTitleOrderAndRequiresPlatformAndSourceOnTheSameCopy() {
        long first = item("Каталог А", null, "GAME", null);
        long second = item("Каталог А", null, "GAME", null);
        jdbc.sql("update user_content set is_favorite = true where id = :id")
                .param("id", profile(1L, second, "PLANNED")).update();
        long third = item("Каталог Б %_", null, "GAME", null);
        long profileId = profile(1L, third, "COMPLETED");
        var pc = copy(profileId, "PC", "STEAM", "PLANNED");
        var console = copy(profileId, "XBOX_SERIES", "XBOX_STORE", "COMPLETED");
        jdbc.sql("update user_game_library set steam_app_id = 123 where id = :id").param("id", pc).update();
        jdbc.sql("insert into steam_game_progress(library_entry_id, total_achievements, unlocked_achievements) values (:id, 3, 1)")
                .param("id", pc).update();
        jdbc.sql("insert into xbox_game_progress(library_entry_id, total_achievements, unlocked_achievements) values (:id, 10, 4)")
                .param("id", console).update();

        var start = new Bounds(0, 1);
        assertEquals(first, games.page("КАТАЛОГ", null, null, null, start).items().getFirst().game().id());
        var withoutCopy = games.page("кАтаЛог", null, null, null, new Bounds(1, 1)).items().getFirst().game();
        assertEquals(second, withoutCopy.id());
        assertNull(withoutCopy.status());
        assertFalse(withoutCopy.favorite());
        long pcId = jdbc.sql("select id from gaming_platforms where code = 'PC'").query(Long.class).single();
        long xboxStore = jdbc.sql("select id from game_sources where code = 'XBOX_STORE'").query(Long.class).single();
        assertEquals(0, games.page("Каталог", null, pcId, xboxStore, start).totalItems());
        assertEquals(0, games.page("Каталог", UserContentStatus.COMPLETED, null, null, start).totalItems());
        var filtered = games.page("%_", UserContentStatus.PLANNED, pcId, null, start);
        assertEquals(1, filtered.totalItems());
        assertEquals(third, filtered.items().getFirst().game().id());
        assertEquals(List.of(console, pc), filtered.items().getFirst().copies().stream()
                .map(GameCatalogService.Copy::id).toList());
        assertEquals(33.33, filtered.items().getFirst().copies().getLast().steam().achievementPercent());
        assertEquals(40, filtered.items().getFirst().copies().getFirst().xbox().achievementPercent());
        assertEquals(1, games.overview().catalog().inLibrary());
        assertEquals(1, games.overview().qualityCount());
        assertEquals(List.of("RAWG", "COVER", "XBOX_LINK"), games.quality().getFirst().issues());
    }

    @Test
    void mediaDetailsReturnOnlyTheSelectedUsersEntryAndAnimeLoadsOneViewingStructure() {
        long film = item("Фильм", "Original title", "MOVIE", "LIVE_ACTION");
        long series = item("Сериал", "TV title", "SERIES", "LIVE_ACTION");
        long animeId = item("Аниме", "Anime title", "ANIME", "ANIME");
        long user = otherUser();
        long filmProfileId = profile(1L, film, "PLANNED");
        profile(user, series, "COMPLETED");
        profile(1L, animeId, "IN_PROGRESS");
        long animeEpisode = episode(animeId);
        long seriesEpisode = episode(series);
        watch(1L, animeEpisode, 1);
        watch(1L, animeEpisode, 2);
        watch(user, animeEpisode, 1);
        watch(1L, seriesEpisode, 1);
        assertEquals(filmProfileId, sqlCount(1, () -> content.getLibraryEntry(film)).orElseThrow().id());
        assertTrue(sqlCount(1, () -> content.getLibraryEntry(series)).isEmpty());
        var view = sqlCount(6, () -> anime.view(animeId));
        assertEquals(UserContentStatus.IN_PROGRESS, view.anime().userStatus());
        assertEquals(2, view.seasons().getFirst().episodes().getFirst().watches().size());
        var animePage = serials.page(ContentType.ANIME, "anime title", UserContentStatus.IN_PROGRESS, new Bounds(0, 1));
        assertEquals(1, animePage.totalItems());
        assertEquals(1, animePage.items().getFirst().watchedEpisodeCount());
        assertEquals(48, animePage.statistics().watchedMinutes());
        assertEquals(0, serials.page(ContentType.SERIES, "TV", UserContentStatus.COMPLETED, new Bounds(0, 1)).totalItems());
        assertEquals(1, serials.page(ContentType.SERIES, "TV", null, new Bounds(1, 1)).statistics().watchedEpisodeCount());
        assertEquals(film, movies.cards("original title", UserContentStatus.PLANNED, new Bounds(0, 1)).items().getFirst().id());
    }

    @Test
    void bookStatisticsIncludeReadingHistoryAcrossPagesForTheCurrentUser() {
        long first = item("Книга А", null, "BOOK", null);
        long second = item("Книга Б", null, "BOOK", null);
        long firstBook = book(first, "Author");
        long secondBook = book(second, "Другой автор");
        profile(1L, first, "IN_PROGRESS");
        profile(1L, second, "COMPLETED");
        jdbc.sql("insert into book_progress(user_id, book_id, current_page) values (1, :book, 20)")
                .param("book", firstBook).update();
        jdbc.sql("""
                insert into reading_sessions(user_id, book_id, started_at, duration_minutes)
                values (1, :first, now(), 30), (1, :second, now(), 40), (:other, :second, now(), 99)
                """).param("first", firstBook).param("second", secondBook).param("other", otherUser()).update();

        var page = books.page("КНИГА", null, new Bounds(0, 1));
        assertEquals(2, page.totalItems());
        assertEquals(firstBook, page.items().getFirst().id());
        assertEquals(20, page.items().getFirst().progressPercent());
        assertEquals(secondBook, books.page("КНИГА", null, new Bounds(1, 1)).items().getFirst().id());
        var filtered = books.page("другой автор", UserContentStatus.COMPLETED, new Bounds(0, 1));
        assertEquals(1, filtered.totalItems());
        assertEquals(secondBook, filtered.items().getFirst().id());
        assertEquals(2, filtered.statistics().sessionCount());
        assertEquals(70, filtered.statistics().readingMinutes());
        assertEquals(page.statistics(), filtered.statistics());
    }

    private <T> T sqlCount(long expected, Supplier<T> action) {
        statistics.clear();
        T result = action.get();
        assertEquals(expected, statistics.getPrepareStatementCount());
        return result;
    }

    private long item(String title, String original, String type, String format) {
        return jdbc.sql("""
                insert into content_items(title, original_title, item_type, format, description)
                values (:title, :original, :type, :format, repeat('Long fixture description. ', 100)) returning id
                """).param("title", title).param("original", original).param("type", type).param("format", format)
                .query(Long.class).single();
    }

    private long otherUser() {
        return jdbc.sql("insert into users(username, timezone) values ('media-query-other-user', 'UTC') returning id")
                .query(Long.class).single();
    }

    private long profile(long user, long contentId, String status) {
        return jdbc.sql("insert into user_content(user_id, content_id, status) values (:user, :id, :status) returning id")
                .param("user", user).param("id", contentId).param("status", status).query(Long.class).single();
    }

    private long copy(long profile, String platform, String source, String status) {
        return jdbc.sql("""
                insert into user_game_library(user_content_id, platform_id, source_id, access_type, status)
                values (:profile, (select id from gaming_platforms where code = :platform),
                        (select id from game_sources where code = :source), 'OWNED', :status) returning id
                """).param("profile", profile).param("platform", platform).param("source", source).param("status", status)
                .query(Long.class).single();
    }

    private long group(long copy, String name) {
        return jdbc.sql("insert into xbox_achievement_groups(library_entry_id, name, group_type) values (:copy, :name, 'DLC') returning id")
                .param("copy", copy).param("name", name).query(Long.class).single();
    }

    private void addSessions(long copy, Long group, int count) {
        jdbc.sql("""
                insert into game_sessions(library_entry_id, started_at, duration_minutes, achievement_group_id)
                select :copy, timestamptz '2026-04-04 00:00:00+00' + make_interval(hours => n), 30, :group
                from generate_series(1, :count) n
                """).param("copy", copy).param("group", group).param("count", count).update();
    }

    private long episode(long contentId) {
        long season = jdbc.sql("insert into content_seasons(content_id, season_number) values (:id, 1) returning id")
                .param("id", contentId).query(Long.class).single();
        return jdbc.sql("insert into content_episodes(season_id, episode_number, title, duration_minutes) values (:id, 1, 'Episode', 24) returning id")
                .param("id", season).query(Long.class).single();
    }

    private void watch(long user, long episode, int number) {
        jdbc.sql("insert into episode_watch_history(user_id, episode_id, watched_at, watch_number) values (:user, :episode, now(), :number)")
                .param("user", user).param("episode", episode).param("number", number).update();
    }

    private long book(long contentId, String author) {
        return jdbc.sql("insert into books(content_id, author, book_format, page_count) values (:id, :author, 'PAPER', 100) returning id")
                .param("id", contentId).param("author", author).query(Long.class).single();
    }
}
