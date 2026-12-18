package com.lifedashboard.content.dto;

import com.lifedashboard.content.UserContentStatus;
import java.time.Instant;

public record LibraryProfileResponse(Long id, UserContentStatus status, Short rating, boolean favorite,
        Instant startedAt, Instant completedAt, String personalNote) {}
