package com.waymarktag.sync.repo;

import com.waymarktag.sync.service.DataPayload;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * 结构化数据访问（wmt_user 的主题/引擎 + wmt_page / wmt_node / wmt_link + wmt_note 便签）。
 * 这些表就是同步接口的唯一数据源，json-to-sql 导入的数据扩展可直接拉取。
 */
@Repository
public class UserDataRepository {

    private final JdbcTemplate jdbc;

    public UserDataRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<UserPrefs> loadPrefs(long userId) {
        List<UserPrefs> rows = jdbc.query(
                "SELECT data_version, theme, engine FROM wmt_user WHERE id = ?",
                (rs, rowNum) -> new UserPrefs(
                        rs.getInt("data_version"),
                        rs.getString("theme"),
                        rs.getString("engine")),
                userId);
        return rows.stream().findFirst();
    }

    public boolean hasPages(long userId) {
        Boolean exists = jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM wmt_page WHERE user_id = ?)",
                Boolean.class,
                userId);
        return Boolean.TRUE.equals(exists);
    }

    public List<PageRow> loadPages(long userId) {
        return jdbc.query(
                "SELECT id, page_key, name FROM wmt_page WHERE user_id = ? ORDER BY sort_order, id",
                (rs, rowNum) -> new PageRow(rs.getLong("id"), rs.getString("page_key"), rs.getString("name")),
                userId);
    }

    public List<NodeRow> loadNodes(long userId) {
        return jdbc.query("""
                SELECT id, page_id, parent_id, node_key, node_type, name
                  FROM wmt_node
                 WHERE user_id = ?
                 ORDER BY depth, sort_order, id
                """,
                (rs, rowNum) -> {
                    long parent = rs.getLong("parent_id");
                    Long parentId = rs.wasNull() ? null : parent;
                    return new NodeRow(
                            rs.getLong("id"),
                            rs.getLong("page_id"),
                            parentId,
                            rs.getString("node_key"),
                            rs.getString("node_type"),
                            rs.getString("name"));
                },
                userId);
    }

    public List<LinkRow> loadLinks(long userId) {
        return jdbc.query("""
                SELECT l.node_id, l.label, l.url
                  FROM wmt_link l
                  JOIN wmt_node n ON n.id = l.node_id
                 WHERE n.user_id = ?
                 ORDER BY l.node_id, l.sort_order, l.id
                """,
                (rs, rowNum) -> new LinkRow(
                        rs.getLong("node_id"),
                        rs.getString("label"),
                        rs.getString("url")),
                userId);
    }

    public List<NoteRow> loadNotes(long userId) {
        return jdbc.query("""
                SELECT note_key, title, content, (EXTRACT(EPOCH FROM updated_at) * 1000)::BIGINT AS updated_ms
                  FROM wmt_note
                 WHERE user_id = ?
                 ORDER BY sort_order, id
                """,
                (rs, rowNum) -> new NoteRow(
                        rs.getString("note_key"),
                        rs.getString("title"),
                        rs.getString("content"),
                        rs.getLong("updated_ms")),
                userId);
    }

    /**
     * 用一份完整的数据替换该用户的分页、节点、链接、便签，并更新主题 / 引擎 / 数据版本。
     * 调用方需保证在事务中执行。
     */
    public void replaceUserData(long userId, DataPayload payload) {
        // 按用户串行化：同一用户并发 PUT（多设备 / 重复提交）时，后到的事务等前一个提交后再删插，
        // 避免两边都删完再插入相同 page_key / node_key 触发唯一约束冲突
        jdbc.queryForObject("SELECT id FROM wmt_user WHERE id = ? FOR UPDATE", Long.class, userId);
        jdbc.update("DELETE FROM wmt_page WHERE user_id = ?", userId);
        jdbc.update("DELETE FROM wmt_note WHERE user_id = ?", userId);

        List<DataPayload.Page> pages = payload.pages();
        for (int pageIndex = 0; pageIndex < pages.size(); pageIndex += 1) {
            DataPayload.Page page = pages.get(pageIndex);
            long pageId = jdbc.queryForObject("""
                    INSERT INTO wmt_page (user_id, page_key, name, sort_order)
                    VALUES (?, ?, ?, ?)
                    RETURNING id
                    """, Long.class, userId, page.id(), page.name(), pageIndex);
            insertItems(userId, pageId, null, page.items(), 0);
        }

        jdbc.update("""
                UPDATE wmt_user
                   SET theme = ?, engine = ?, data_version = ?, updated_at = now()
                 WHERE id = ?
                """, payload.theme(), payload.engine(), payload.version(), userId);

        List<DataPayload.Note> notes = payload.notes();
        if (notes != null) {
            for (int noteIndex = 0; noteIndex < notes.size(); noteIndex += 1) {
                DataPayload.Note note = notes.get(noteIndex);
                jdbc.update("""
                        INSERT INTO wmt_note (user_id, note_key, title, content, sort_order, updated_at)
                        VALUES (?, ?, ?, ?, ?, to_timestamp(?::double precision / 1000.0))
                        """, userId, note.id(), note.title(), note.content(), noteIndex, note.updatedAt());
            }
        }
    }

    private void insertItems(long userId, long pageId, Long parentId,
                             List<DataPayload.Node> items, int depth) {
        if (items == null) {
            return;
        }
        for (int index = 0; index < items.size(); index += 1) {
            DataPayload.Node node = items.get(index);
            long nodeId;
            if (parentId == null) {
                nodeId = jdbc.queryForObject("""
                        INSERT INTO wmt_node (user_id, page_id, parent_id, node_key, node_type, name, sort_order, depth)
                        VALUES (?, ?, NULL, ?, ?, ?, ?, ?)
                        RETURNING id
                        """, Long.class, userId, pageId, node.id(), node.type(), node.name(), index, depth);
            } else {
                nodeId = jdbc.queryForObject("""
                        INSERT INTO wmt_node (user_id, page_id, parent_id, node_key, node_type, name, sort_order, depth)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        RETURNING id
                        """, Long.class, userId, pageId, parentId, node.id(), node.type(), node.name(), index, depth);
            }

            if ("folder".equals(node.type())) {
                insertItems(userId, pageId, nodeId, node.items(), depth + 1);
            } else if (node.links() != null) {
                for (int linkIndex = 0; linkIndex < node.links().size(); linkIndex += 1) {
                    DataPayload.Link link = node.links().get(linkIndex);
                    jdbc.update("""
                            INSERT INTO wmt_link (node_id, label, url, sort_order)
                            VALUES (?, ?, ?, ?)
                            """, nodeId, link.label(), link.url(), linkIndex);
                }
            }
        }
    }

    public record UserPrefs(int dataVersion, String theme, String engine) {
    }

    public record PageRow(long id, String pageKey, String name) {
    }

    public record NodeRow(long id, long pageId, Long parentId, String nodeKey, String nodeType, String name) {
    }

    public record LinkRow(long nodeId, String label, String url) {
    }

    public record NoteRow(String noteKey, String title, String content, long updatedAt) {
    }
}
