package com.lifedashboard.game;

import com.lifedashboard.content.UserContentStatus;
import com.lifedashboard.content.dto.CatalogPage.Bounds;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

@Service
@Transactional(readOnly = true)
public class GameCatalogService {
    private static final String FROM = """
            from content_items c
            left join user_content uc on uc.content_id = c.id and uc.user_id = :userId
            left join lateral (
                select g.id, g.status
                from user_game_library g where g.user_content_id = uc.id
                order by g.id limit 1
            ) first_copy on true
            where c.item_type = 'GAME'
            """;
    private static final String FILTER = """
            and (:search = '' or strpos(lower(c.title), lower(:search)) > 0)
            and (:status = '' or first_copy.status = :status)
            and ((:platform = 0 and :source = 0) or exists (
                select 1 from user_game_library g where g.user_content_id = uc.id
                and (:platform = 0 or g.platform_id = :platform)
                and (:source = 0 or g.source_id = :source)
            ))
            """;
    private static final String XBOX_PLATFORM = "(starts_with(p.code, 'XBOX_') or p.code = 'ORIGINAL_XBOX')";
    private static final String XBOX_SUPPORT = "(" + XBOX_PLATFORM
            + " or (p.code = 'PC' and s.code in ('MICROSOFT_STORE', 'GAME_PASS')))";
    private static final String COPY_FROM = """
            from user_game_library g
            join user_content uc on uc.id = g.user_content_id
            join gaming_platforms p on p.id = g.platform_id
            join game_sources s on s.id = g.source_id
            left join steam_game_progress st on st.library_entry_id = g.id
            left join xbox_game_progress x on x.library_entry_id = g.id
            """;
    private static final String COPY_JOINS = COPY_FROM + " where uc.user_id = :userId";
    private static final String QUALITY = """
            with issues as (
                select c.id, c.title, c.cover_url, c.release_year,
                       concat_ws(',',
                           case when c.rawg_id is null and coalesce(c.rawg_slug, '') = '' then 'RAWG' end,
                           case when coalesce(c.cover_url, '') = '' then 'COVER' end,
                           case when bool_or(s.code = 'STEAM' and g.steam_app_id is null) then 'STEAM_LINK' end,
                           case when bool_or(""" + XBOX_SUPPORT + """
                               and g.xbox_title_id is null) then 'XBOX_LINK' end,
                           case when bool_or(s.code = 'STEAM' and g.steam_app_id is not null and st.id is null)
                               then 'STEAM_PROGRESS' end,
                           case when bool_or(""" + XBOX_SUPPORT + """
                               and g.xbox_title_id is not null and x.id is null) then 'XBOX_PROGRESS' end,
                           case when bool_or(""" + XBOX_SUPPORT + """
                               and g.xbox_title_id is not null and x.achievement_details_status in
                               ('NOT_SYNCHRONIZED', 'DETAILS_UNAVAILABLE', 'POSSIBLE_PC_VERSION', 'TITLE_PLATFORM_MISMATCH'))
                               then 'XBOX_DETAILS' end) as kinds
            """ + COPY_FROM + """
                join content_items c on c.id = uc.content_id
                where uc.user_id = :userId and c.item_type = 'GAME'
                group by c.id
            )
            """;

    private final JdbcClient jdbc;
    private final GameSessionService sessions;
    private final long userId;

    public GameCatalogService(JdbcClient jdbc, GameSessionService sessions, @Value("${app.default-user-id}") long userId) {
        this.jdbc = jdbc;
        this.sessions = sessions;
        this.userId = userId;
    }

    public record Card(long id, String title, String coverUrl, String backgroundUrl, Integer releaseYear,
            String genre, String rawgSlug, UserContentStatus status, Short rating, boolean favorite) {}
    public record Source(long id, String name) {}
    public record Copy(long id, long contentId, Source platform, Source source, UserContentStatus status,
            XboxProgress xbox, SteamProgress steam) {}
    public record XboxProgress(int totalAchievements, int unlockedAchievements, double achievementPercent,
            int totalGamerscore, int earnedGamerscore, OffsetDateTime lastUpdatedAt) {}
    public record SteamProgress(int totalAchievements, int unlockedAchievements, double achievementPercent,
            OffsetDateTime lastSyncedAt) {}
    public record Item(Card game, List<Copy> copies) {}
    public record Page(List<Item> items, long totalItems) {}
    public record CatalogTotals(long total, long inLibrary, long notStarted, long planned, long completed,
            long inProgress, long paused, long dropped) {}
    public record CopyTotals(long xboxGames, long xboxProgressGames, long pcGames, long gamePassGames,
            long steamGames, long eaGames, long epicGames, long ubisoftGames, long steamAchievements,
            long xboxAchievements, long gamerscore) {}
    public record Overview(CatalogTotals catalog, CopyTotals copies, long qualityCount,
            GameSessionService.SessionOverview sessions) {}
    public record QualityGame(long id, String title, String coverUrl, Integer releaseYear) {}
    public record QualityRow(QualityGame game, List<String> issues) {}

    public Page page(String query, UserContentStatus status, Long platformId, Long sourceId, Bounds bounds) {
        var cards = filtered("""
                select c.id, c.title, c.cover_url, c.background_url, c.release_year, c.genre, c.rawg_slug,
                       first_copy.status, uc.rating, coalesce(uc.is_favorite, false) and first_copy.id is not null as favorite
                """ + FROM + FILTER + """
                order by c.title, c.id
                limit :limit offset :offset
                """, query, status, platformId, sourceId).param("limit", bounds.limit()).param("offset", bounds.offset())
                .query(Card.class).list();
        long total = filtered("select count(*) " + FROM + FILTER, query, status, platformId, sourceId)
                .query(Long.class).single();
        if (cards.isEmpty()) return new Page(List.of(), total);
        Map<Long, List<Copy>> copies = jdbc.sql("""
                select g.id, uc.content_id, g.status, p.id as platform_id, p.name as platform_name,
                       s.id as source_id, s.name as source_name,
                       x.last_updated_at, x.total_achievements as xbox_total, x.unlocked_achievements as xbox_unlocked,
                       x.total_gamerscore, x.earned_gamerscore,
                       st.last_synced_at, st.total_achievements as steam_total, st.unlocked_achievements as steam_unlocked
                """ + COPY_JOINS + " and uc.content_id in (:ids) order by g.id desc")
                .param("userId", userId).param("ids", cards.stream().map(Card::id).toList())
                .query(this::copy).list().stream().collect(Collectors.groupingBy(Copy::contentId));
        return new Page(cards.stream().map(card -> new Item(card, copies.getOrDefault(card.id(), List.of()))).toList(),
                total);
    }

    public Overview overview() {
        var catalog = jdbc.sql("""
                select count(*) as total, count(first_copy.id) as in_library,
                       count(*) filter (where first_copy.status = 'NOT_STARTED') as not_started,
                       count(*) filter (where first_copy.status = 'PLANNED') as planned,
                       count(*) filter (where first_copy.status = 'COMPLETED') as completed,
                       count(*) filter (where first_copy.status = 'IN_PROGRESS') as in_progress,
                       count(*) filter (where first_copy.status = 'PAUSED') as paused,
                       count(*) filter (where first_copy.status = 'DROPPED') as dropped
                """ + FROM).param("userId", userId).query(CatalogTotals.class).single();
        var copies = jdbc.sql("""
                select count(distinct uc.content_id) filter (where """ + XBOX_PLATFORM + """
                       ) as xbox_games,
                       count(distinct uc.content_id) filter (where """ + XBOX_SUPPORT + """
                       ) as xbox_progress_games,
                       count(distinct uc.content_id) filter (where p.code = 'PC') as pc_games,
                       count(distinct uc.content_id) filter (where s.code = 'GAME_PASS') as game_pass_games,
                       count(distinct uc.content_id) filter (where s.code = 'STEAM') as steam_games,
                       count(distinct uc.content_id) filter (where s.code = 'EA_APP') as ea_games,
                       count(distinct uc.content_id) filter (where s.code = 'EPIC_GAMES_STORE') as epic_games,
                       count(distinct uc.content_id) filter (where s.code = 'UBISOFT_CONNECT') as ubisoft_games,
                       coalesce(sum(st.unlocked_achievements), 0) as steam_achievements,
                       coalesce(sum(x.unlocked_achievements), 0) as xbox_achievements,
                       coalesce(sum(x.earned_gamerscore), 0) as gamerscore
                """ + COPY_JOINS).param("userId", userId).query(CopyTotals.class).single();
        long qualityCount = jdbc.sql(QUALITY + "select count(*) from issues where kinds <> ''")
                .param("userId", userId).query(Long.class).single();
        return new Overview(catalog, copies, qualityCount, sessions.overview());
    }

    public List<QualityRow> quality() {
        return jdbc.sql(QUALITY + "select * from issues where kinds <> ''")
                .param("userId", userId).query((rs, row) -> new QualityRow(
                        new QualityGame(rs.getLong("id"), rs.getString("title"), rs.getString("cover_url"),
                                rs.getObject("release_year", Integer.class)),
                        List.of(rs.getString("kinds").split(",")))).list();
    }

    private JdbcClient.StatementSpec filtered(String sql, String query, UserContentStatus status, Long platform, Long source) {
        return jdbc.sql(sql).param("userId", userId).param("search", query == null ? "" : query.strip())
                .param("status", status == null ? "" : status.name()).param("platform", platform == null ? 0L : platform)
                .param("source", source == null ? 0L : source);
    }

    private Copy copy(ResultSet rs, int row) throws SQLException {
        var xboxDate = rs.getObject("last_updated_at", OffsetDateTime.class);
        int xboxTotal = rs.getInt("xbox_total");
        int xboxUnlocked = rs.getInt("xbox_unlocked");
        XboxProgress xbox = xboxDate == null ? null : new XboxProgress(xboxTotal, xboxUnlocked,
                percent(xboxTotal, xboxUnlocked), rs.getInt("total_gamerscore"), rs.getInt("earned_gamerscore"), xboxDate);
        var steamDate = rs.getObject("last_synced_at", OffsetDateTime.class);
        int steamTotal = rs.getInt("steam_total");
        int steamUnlocked = rs.getInt("steam_unlocked");
        SteamProgress steam = steamDate == null ? null : new SteamProgress(steamTotal, steamUnlocked,
                percent(steamTotal, steamUnlocked), steamDate);
        return new Copy(rs.getLong("id"), rs.getLong("content_id"),
                new Source(rs.getLong("platform_id"), rs.getString("platform_name")),
                new Source(rs.getLong("source_id"), rs.getString("source_name")),
                UserContentStatus.valueOf(rs.getString("status")), xbox, steam);
    }

    private static double percent(int total, int value) {
        return total == 0 ? 0 : Math.round(value * 10000.0 / total) / 100.0;
    }
}
