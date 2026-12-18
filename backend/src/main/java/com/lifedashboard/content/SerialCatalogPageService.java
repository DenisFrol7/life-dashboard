package com.lifedashboard.content;

import com.lifedashboard.content.dto.CatalogPage;
import com.lifedashboard.content.dto.CatalogPage.Bounds;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class SerialCatalogPageService {
    private static final String FROM = """
            from content_items c
            left join user_content uc on uc.content_id = c.id and uc.user_id = :userId
            where c.item_type = :type
            """;
    private static final String FILTER = """
            (:search = '' or strpos(lower(c.title || ' ' || coalesce(c.original_title, '')), lower(:search)) > 0)
            and (:status = '' or uc.status = :status)
            """;

    private final JdbcClient jdbc;
    private final long userId;

    public SerialCatalogPageService(JdbcClient jdbc, @Value("${app.default-user-id}") long userId) {
        this.jdbc = jdbc;
        this.userId = userId;
    }

    public record Card(long id, String title, String originalTitle, Integer releaseYear, String coverUrl,
            ReleaseStatus releaseStatus, String genre, UserContentStatus userStatus, Short rating, boolean favorite,
            long seasonCount, long episodeCount, long watchedEpisodeCount) {}

    public record Statistics(long total, long completed, long inProgress, long planned, long paused, long dropped,
            long watchedEpisodeCount, long watchedMinutes) {}

    public CatalogPage<Card, Statistics> page(ContentType type, String query, UserContentStatus status, Bounds bounds) {
        String search = query == null ? "" : query.strip();
        String statusValue = status == null ? "" : status.name();
        var cards = statement("""
                with page as (
                    select c.id, c.title, c.original_title, c.release_year, c.cover_url, c.release_status, c.genre,
                           uc.status as user_status, uc.rating, coalesce(uc.is_favorite, false) as favorite
                """ + FROM + " and " + FILTER + """
                    order by c.title, c.id
                    limit :limit offset :offset
                )
                select p.*, count(distinct s.id) as season_count, count(distinct e.id) as episode_count,
                       count(distinct e.id) filter (where w.id is not null) as watched_episode_count
                from page p
                left join content_seasons s on s.content_id = p.id
                left join content_episodes e on e.season_id = s.id
                left join episode_watch_history w on w.episode_id = e.id and w.user_id = :userId
                group by p.id, p.title, p.original_title, p.release_year, p.cover_url, p.release_status, p.genre,
                         p.user_status, p.rating, p.favorite
                order by p.title, p.id
                """, type, search, statusValue).param("limit", bounds.limit()).param("offset", bounds.offset())
                .query(Card.class).list();

        var totals = statement("""
                with watched_totals as (
                    select count(distinct e.id) as episode_count, coalesce(sum(e.duration_minutes), 0) as minutes
                      from episode_watch_history w
                      join content_episodes e on e.id = w.episode_id
                      join content_seasons s on s.id = e.season_id
                      join content_items watched on watched.id = s.content_id
                     where w.user_id = :userId and watched.item_type = :type
                )
                select count(*) as total,
                       count(*) filter (where uc.status = 'COMPLETED') as completed,
                       count(*) filter (where uc.status = 'IN_PROGRESS') as in_progress,
                       count(*) filter (where uc.status = 'PLANNED') as planned,
                       count(*) filter (where uc.status = 'PAUSED') as paused,
                       count(*) filter (where uc.status = 'DROPPED') as dropped,
                       count(*) filter (where
                """ + FILTER + """
                       ) as total_items,
                       (select episode_count from watched_totals) as watched_episode_count,
                       (select minutes from watched_totals) as watched_minutes
                """ + FROM, type, search, statusValue).query((rs, row) ->
                new Totals(rs.getLong("total_items"), new Statistics(rs.getLong("total"), rs.getLong("completed"),
                        rs.getLong("in_progress"), rs.getLong("planned"), rs.getLong("paused"), rs.getLong("dropped"),
                        rs.getLong("watched_episode_count"), rs.getLong("watched_minutes")))).single();
        return new CatalogPage<>(cards, totals.filtered(), totals.statistics());
    }

    private record Totals(long filtered, Statistics statistics) {}

    private JdbcClient.StatementSpec statement(String sql, ContentType type, String search, String status) {
        return jdbc.sql(sql).param("userId", userId).param("type", type.name())
                .param("search", search).param("status", status);
    }
}
