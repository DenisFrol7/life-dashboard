package com.lifedashboard.content;

import com.lifedashboard.content.dto.SeriesCatalogResponse;
import com.lifedashboard.content.dto.CatalogPage;
import org.springframework.web.bind.annotation.*;
import java.util.List;

@RestController
@io.swagger.v3.oas.annotations.tags.Tag(name = "Series")
@RequestMapping("/api/series")
public class SeriesCatalogController {
    private final SeriesCatalogService service;
    private final SerialCatalogPageService pages;

    public SeriesCatalogController(SeriesCatalogService service, SerialCatalogPageService pages) {
        this.service = service;
        this.pages = pages;
    }

    @GetMapping("/page")
    public CatalogPage<SerialCatalogPageService.Card, SerialCatalogPageService.Statistics> page(
            @RequestParam(required = false) String query, @RequestParam(required = false) UserContentStatus status,
            @RequestParam(defaultValue = "0") int offset, @RequestParam(defaultValue = "50") int limit) {
        return pages.page(ContentType.SERIES, query, status, new CatalogPage.Bounds(offset, limit));
    }

    @GetMapping
    public List<SeriesCatalogResponse> getAll() { return service.getAll(); }
}
