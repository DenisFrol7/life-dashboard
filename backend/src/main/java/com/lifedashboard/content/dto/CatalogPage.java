package com.lifedashboard.content.dto;

import java.util.List;

public record CatalogPage<T, S>(List<T> items, long totalItems, S statistics) {
    public record Bounds(int offset, int limit) {
        public Bounds {
            offset = Math.max(0, offset);
            limit = Math.max(1, Math.min(100, limit));
        }
    }
}
