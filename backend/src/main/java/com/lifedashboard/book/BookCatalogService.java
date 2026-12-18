package com.lifedashboard.book;

import com.lifedashboard.content.UserContentStatus;
import com.lifedashboard.content.dto.CatalogPage;
import com.lifedashboard.content.dto.CatalogPage.Bounds;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class BookCatalogService {
    private static final String FROM = """
            from books b
            join content_items c on c.id = b.content_id
            left join user_content uc on uc.content_id = b.content_id and uc.user_id = :userId
            """;
    private static final String FILTER = """
            (:search = '' or strpos(lower(c.title || ' ' || b.author), lower(:search)) > 0)
            and (:status = '' or uc.status = :status)
            """;
    private final JdbcClient jdbc;
    private final long userId;

    public BookCatalogService(JdbcClient jdbc, @Value("${app.default-user-id}") long userId) {
        this.jdbc = jdbc;
        this.userId = userId;
    }

    public record Card(long id, String title, String author, BookFormat bookFormat, Integer pageCount,
            Integer durationMinutes, Integer releaseYear, String genre, String coverUrl, Long libraryEntryId,
            UserContentStatus status, Short rating, boolean favorite, Integer currentPage, Integer currentMinute,
            double progressPercent) {}

    public record Statistics(long total, long inLibrary, long notStarted, long inProgress, long planned,
            long completed, long paused, long dropped, long paper, long ebook, long audiobook,
            long sessionCount, long readingMinutes) {}

    public CatalogPage<Card, Statistics> page(String query, UserContentStatus status, Bounds bounds) {
        String search = query == null ? "" : query.strip();
        String statusValue = status == null ? "" : status.name();
        var cards = statement("""
                select b.id, c.title, b.author, b.book_format, b.page_count, b.duration_minutes, c.release_year,
                       c.genre, c.cover_url, uc.id as library_entry_id, uc.status, uc.rating,
                       coalesce(uc.is_favorite, false) as favorite,
                       case when uc.id is not null or bp.id is not null then coalesce(bp.current_page, 0) end as current_page,
                       case when uc.id is not null or bp.id is not null then coalesce(bp.current_minute, 0) end as current_minute,
                       coalesce(round(case when b.book_format = 'AUDIOBOOK'
                           then coalesce(bp.current_minute, 0) * 100.0 / nullif(b.duration_minutes, 0)
                           else coalesce(bp.current_page, 0) * 100.0 / nullif(b.page_count, 0) end, 2), 0) as progress_percent
                """ + FROM + """
                left join book_progress bp on bp.book_id = b.id and bp.user_id = :userId
                where
                """ + FILTER + """
                order by c.title, b.id
                limit :limit offset :offset
                """, search, statusValue).param("limit", bounds.limit()).param("offset", bounds.offset())
                .query(Card.class).list();

        var stats = statement("""
                with reading as (
                    select count(*) as session_count, coalesce(sum(duration_minutes), 0) as reading_minutes
                    from reading_sessions
                    where user_id = :userId
                )
                select count(*) as total, count(uc.id) as in_library,
                       count(*) filter (where uc.status = 'NOT_STARTED') as not_started,
                       count(*) filter (where uc.status = 'IN_PROGRESS') as in_progress,
                       count(*) filter (where uc.status = 'PLANNED') as planned,
                       count(*) filter (where uc.status = 'COMPLETED') as completed,
                       count(*) filter (where uc.status = 'PAUSED') as paused,
                       count(*) filter (where uc.status = 'DROPPED') as dropped,
                       count(*) filter (where b.book_format = 'PAPER') as paper,
                       count(*) filter (where b.book_format = 'EBOOK') as ebook,
                       count(*) filter (where b.book_format = 'AUDIOBOOK') as audiobook,
                       count(*) filter (where
                """ + FILTER + """
                       ) as total_items,
                       (select session_count from reading) as session_count,
                       (select reading_minutes from reading) as reading_minutes
                """ + FROM, search, statusValue).query((rs, row) ->
                new Totals(rs.getLong("total_items"), new Statistics(rs.getLong("total"), rs.getLong("in_library"),
                        rs.getLong("not_started"), rs.getLong("in_progress"), rs.getLong("planned"), rs.getLong("completed"),
                        rs.getLong("paused"), rs.getLong("dropped"), rs.getLong("paper"), rs.getLong("ebook"),
                        rs.getLong("audiobook"), rs.getLong("session_count"), rs.getLong("reading_minutes")))).single();
        return new CatalogPage<>(cards, stats.filtered(), stats.statistics());
    }

    private record Totals(long filtered, Statistics statistics) {}

    private JdbcClient.StatementSpec statement(String sql, String search, String status) {
        return jdbc.sql(sql).param("userId", userId).param("search", search).param("status", status);
    }
}
