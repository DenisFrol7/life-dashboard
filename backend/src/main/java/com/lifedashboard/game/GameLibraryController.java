package com.lifedashboard.game;

import com.lifedashboard.content.UserContentStatus;
import com.lifedashboard.content.dto.CatalogPage.Bounds;
import com.lifedashboard.content.dto.LibraryEntryRequest;
import com.lifedashboard.content.dto.LibraryEntryResponse;
import com.lifedashboard.game.dto.*;
import jakarta.validation.Valid;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import java.net.URI;
import java.util.List;

@RestController
@io.swagger.v3.oas.annotations.tags.Tag(name = "Games")
@RequestMapping("/api/games")
public class GameLibraryController {
    private final GameLibraryService service;
    private final GameCatalogService catalog;
    public GameLibraryController(GameLibraryService service, GameCatalogService catalog) {
        this.service = service;
        this.catalog = catalog;
    }
    @GetMapping("/catalog")
    public GameCatalogService.Page catalog(@RequestParam(required = false) String query,
            @RequestParam(required = false) UserContentStatus status,
            @RequestParam(required = false) Long platformId, @RequestParam(required = false) Long sourceId,
            @RequestParam(defaultValue = "0") int offset, @RequestParam(defaultValue = "50") int limit) {
        return catalog.page(query, status, platformId, sourceId, new Bounds(offset, limit));
    }
    @GetMapping("/catalog/overview")
    public GameCatalogService.Overview overview() { return catalog.overview(); }
    @GetMapping("/catalog/quality")
    public List<GameCatalogService.QualityRow> quality() { return catalog.quality(); }
    @GetMapping("/platforms") public List<ReferenceResponse> platforms() { return service.platforms(); }
    @GetMapping("/sources") public List<ReferenceResponse> sources() { return service.sources(); }
    @PostMapping("/library/{contentId}")
    public ResponseEntity<GameLibraryResponse> create(@PathVariable Long contentId,
            @Valid @RequestBody GameLibraryRequest request) {
        GameLibraryResponse result = service.create(contentId, request);
        return ResponseEntity.created(URI.create("/api/games/library/" + result.id())).body(result);
    }
    @GetMapping("/library") public List<GameLibraryResponse> getAll(
            @RequestParam(required = false) UserContentStatus status,
            @RequestParam(required = false) Long platformId) { return service.getAll(status, platformId); }
    @GetMapping("/library/{id}") public GameLibraryResponse get(@PathVariable Long id) { return service.get(id); }
    @GetMapping("/content/{contentId}/library")
    public List<GameLibraryResponse> forGame(@PathVariable Long contentId) { return service.forGame(contentId); }
    @PutMapping("/library/{id}") public GameLibraryResponse update(@PathVariable Long id,
            @Valid @RequestBody GameLibraryRequest request) { return service.update(id, request); }
    @DeleteMapping("/library/{id}") public ResponseEntity<Void> delete(@PathVariable Long id) {
        service.delete(id); return ResponseEntity.noContent().build();
    }
    @PutMapping("/profile/{contentId}") public LibraryEntryResponse updateProfile(@PathVariable Long contentId,
            @Valid @RequestBody LibraryEntryRequest request) { return service.updateProfile(contentId, request); }
}
