package com.lifedashboard.data;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AutomaticBackupRetentionTests {

    @TempDir
    Path directory;

    @Test
    void keepsTheConfiguredNumberOfAutomaticCopiesAndLeavesOtherFilesAlone() throws IOException {
        Files.writeString(directory.resolve("daily-2026-12-01.zip"), "full backup");
        Files.writeString(directory.resolve("manual.json"), "manual export");
        var backups = service(2);

        Path first = backups.createAutomaticBackup();
        Path second = backups.createAutomaticBackup();
        assertNotEquals(first, second);
        Path latest = null;
        for (int index = 0; index < 12; index++) latest = backups.createAutomaticBackup();

        assertTrue(Files.isRegularFile(latest));
        assertTrue(Files.readString(latest).contains("\"formatVersion\":1"));
        assertTrue(Files.exists(directory.resolve("daily-2026-12-01.zip")));
        assertTrue(Files.exists(directory.resolve("manual.json")));
        try (var files = Files.list(directory)) {
            assertEquals(4, files.count());
        }
    }

    @Test
    void leavesAutomaticCopiesInPlaceByDefault() throws IOException {
        var backups = service(0);
        Path first = backups.createAutomaticBackup();
        Path second = backups.createAutomaticBackup();

        assertTrue(Files.isRegularFile(first));
        assertTrue(Files.isRegularFile(second));
    }

    private DataTransferService service(int keepCount) {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForObject(anyString(), eq(String.class))).thenReturn("35");
        Clock clock = Clock.fixed(Instant.parse("2026-12-05T00:00:00Z"), ZoneOffset.UTC);
        return new DataTransferService(jdbc, directory, clock, keepCount);
    }
}
