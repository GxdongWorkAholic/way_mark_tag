package com.waymarktag.sync.repo;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import org.junit.jupiter.api.Test;

class ToolbarPermissionRepositoryTest {

    @Test
    void parsesBackslashSeparatedPermissions() {
        assertEquals(List.of("resetToken", "stickyNote"),
                ToolbarPermissionRepository.parse("resetToken\\stickyNote"));
        assertEquals(List.of("stickyNote"),
                ToolbarPermissionRepository.parse(" stickyNote \\ "));
        assertTrue(ToolbarPermissionRepository.parse("").isEmpty());
        assertTrue(ToolbarPermissionRepository.parse(null).isEmpty());
    }

    @Test
    void mergesMultiplePermissionRows() {
        assertEquals(List.of("resetToken", "stickyNote"),
                ToolbarPermissionRepository.parseAll(List.of("resetToken", "stickyNote")));
        // 兼容旧写法：单条记录里用反斜杠分隔，与其他记录合并后去重
        assertEquals(List.of("resetToken", "stickyNote"),
                ToolbarPermissionRepository.parseAll(List.of("resetToken\\stickyNote", "stickyNote")));
        assertTrue(ToolbarPermissionRepository.parseAll(List.of()).isEmpty());
    }

    @Test
    void normalizesRole() {
        assertEquals("user", ToolbarPermissionRepository.normalizeRole(null));
        assertEquals("user", ToolbarPermissionRepository.normalizeRole("root"));
        assertEquals("dev", ToolbarPermissionRepository.normalizeRole("dev"));
        assertEquals("admin", ToolbarPermissionRepository.normalizeRole("admin"));
    }
}
