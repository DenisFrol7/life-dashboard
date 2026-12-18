package com.lifedashboard.content;

import com.lifedashboard.content.dto.*;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import java.net.URI;
import java.util.List;

@RestController
@io.swagger.v3.oas.annotations.tags.Tag(name = "Anime")
@RequestMapping("/api/anime")
public class AnimeController {
    private final AnimeService service;
    private final ViewingService viewingService;
    private final SerialCatalogPageService pages;

    public AnimeController(AnimeService service, ViewingService viewingService, SerialCatalogPageService pages) {
        this.service = service; this.viewingService = viewingService;
        this.pages = pages;
    }
    @PostMapping
    public ResponseEntity<AnimeDetailsResponse> create(@Valid @RequestBody AnimeRequest request) {
        AnimeDetailsResponse result = service.create(request);
        return ResponseEntity.created(URI.create("/api/anime/" + result.id())).body(result);
    }
    @GetMapping
    public List<AnimeSummaryResponse> getAll(@RequestParam(required = false) ReleaseStatus releaseStatus,
            @RequestParam(required = false) UserContentStatus status) {
        return service.getAll(releaseStatus, status);
    }
    @GetMapping("/{id}") public AnimeDetailsResponse get(@PathVariable Long id) { return service.get(id); }
    @GetMapping("/{id}/view")
    public AnimeService.AnimeView view(@PathVariable Long id) { return service.view(id); }
    @GetMapping("/page")
    public CatalogPage<SerialCatalogPageService.Card, SerialCatalogPageService.Statistics> page(
            @RequestParam(required = false) String query, @RequestParam(required = false) UserContentStatus status,
            @RequestParam(defaultValue = "0") int offset, @RequestParam(defaultValue = "50") int limit) {
        return pages.page(ContentType.ANIME, query, status, new CatalogPage.Bounds(offset, limit));
    }
    @PutMapping("/{id}") public AnimeDetailsResponse update(@PathVariable Long id,
            @Valid @RequestBody AnimeRequest request) { return service.update(id, request); }
    @DeleteMapping("/{id}") public ResponseEntity<Void> delete(@PathVariable Long id) {
        service.delete(id); return ResponseEntity.noContent().build();
    }
    @PutMapping("/{id}/library") public AnimeDetailsResponse putInLibrary(@PathVariable Long id,
            @Valid @RequestBody LibraryEntryRequest request) { return service.putInLibrary(id, request); }
    @DeleteMapping("/{id}/library") public ResponseEntity<Void> removeFromLibrary(@PathVariable Long id) {
        service.removeFromLibrary(id); return ResponseEntity.noContent().build();
    }
    @PostMapping("/{id}/seasons") public ResponseEntity<AnimeDetailsResponse> createSeason(@PathVariable Long id,
            @Valid @RequestBody com.lifedashboard.content.dto.SeasonRequest request) {
        service.get(id);
        viewingService.createSeason(id, request);
        return ResponseEntity.status(201).body(service.get(id));
    }
    @PostMapping("/seasons/{seasonId}/episodes") public ResponseEntity<AnimeDetailsResponse> createEpisode(
            @PathVariable Long seasonId, @Valid @RequestBody com.lifedashboard.content.dto.EpisodeRequest request) {
        long animeId = viewingService.contentIdForSeason(seasonId);
        service.get(animeId);
        viewingService.createEpisode(seasonId, request);
        return ResponseEntity.status(201).body(service.get(animeId));
    }
    @PostMapping("/episodes/{episodeId}/watches") public ResponseEntity<AnimeDetailsResponse> watchEpisode(
            @PathVariable Long episodeId, @RequestBody(required = false) com.lifedashboard.content.dto.WatchRequest request) {
        long animeId = viewingService.contentIdForEpisode(episodeId);
        service.get(animeId);
        viewingService.watchEpisode(episodeId, request);
        return ResponseEntity.status(201).body(service.get(animeId));
    }
}
