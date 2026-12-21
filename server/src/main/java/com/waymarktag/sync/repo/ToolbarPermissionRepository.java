package com.waymarktag.sync.repo;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * 角色工具栏权限（wmt_toolbar_permission）。
 * 一个按钮对应一条记录：role + type + permissions（如 dev / toolbar / resetToken）。
 * 同一角色有多个按钮时就是多条记录；兼容单条记录里用反斜杠 \ 分隔多个按钮的写法。
 * 表里没有对应记录时回落到代码内置的默认权限，保证旧库 / 未初始化数据也能正常展示。
 */
@Repository
public class ToolbarPermissionRepository {

    public static final String TYPE_TOOLBAR = "toolbar";

    private static final Map<String, List<String>> DEFAULT_BY_ROLE = Map.of(
            "user", List.of("stickyNote"),
            "dev", List.of("resetToken", "stickyNote"),
            "admin", List.of("resetToken", "stickyNote"));

    private final JdbcTemplate jdbc;

    public ToolbarPermissionRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** 查询某个角色在指定权限类型下允许展示的按钮标识列表（该角色可有多条权限记录）。 */
    public List<String> findPermissions(String role, String type) {
        List<String> rows = jdbc.query(
                "SELECT permissions FROM wmt_toolbar_permission WHERE role = ? AND type = ? ORDER BY id",
                (rs, rowNum) -> rs.getString("permissions"),
                role, type);
        if (rows.isEmpty()) {
            return DEFAULT_BY_ROLE.getOrDefault(role, DEFAULT_BY_ROLE.get("user"));
        }
        return parseAll(rows);
    }

    /** 合并多条权限记录并去重（单条记录里出现反斜杠分隔的旧写法也能兼容）。 */
    public static List<String> parseAll(List<String> rows) {
        Set<String> out = new LinkedHashSet<>();
        if (rows != null) {
            for (String row : rows) {
                out.addAll(parse(row));
            }
        }
        return new ArrayList<>(out);
    }

    /** 把 resetToken\stickyNote 形式的字符串拆成去重后的列表。 */
    public static List<String> parse(String raw) {
        if (raw == null || raw.isBlank()) {
            return List.of();
        }
        Set<String> out = new LinkedHashSet<>();
        for (String part : raw.split("\\\\")) {
            String trimmed = part.trim();
            if (!trimmed.isEmpty()) {
                out.add(trimmed);
            }
        }
        return new ArrayList<>(out);
    }

    /** 规整角色：只接受 user / dev / admin，其余一律按 user 处理。 */
    public static String normalizeRole(String role) {
        if ("dev".equals(role) || "admin".equals(role)) {
            return role;
        }
        return "user";
    }
}
