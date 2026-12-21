package com.waymarktag.sync.service;

import com.waymarktag.sync.config.WaymarkTagProperties;
import com.waymarktag.sync.crypto.CryptoService;
import com.waymarktag.sync.repo.UserDataRepository;
import com.waymarktag.sync.repo.UserDataRepository.LinkRow;
import com.waymarktag.sync.repo.UserDataRepository.NodeRow;
import com.waymarktag.sync.repo.UserDataRepository.NoteRow;
import com.waymarktag.sync.repo.UserDataRepository.PageRow;
import com.waymarktag.sync.repo.UserDataRepository.UserPrefs;
import com.waymarktag.sync.web.ApiException;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/**
 * 同步数据读写：以结构化表（wmt_user 的 theme/engine/data_version + wmt_page / wmt_node / wmt_link + wmt_note）为唯一数据源。
 *
 * PUT：校验信封 → 用请求 Token 派生的 encKey 解密明文 JSON → 校验后整体替换结构化表。
 * GET：从结构化表组装 JSON → 用 encKey 加密成信封（由 Controller 签名后返回）。
 * 请求 / 响应的密文格式与扩展端 remote.js 保持一致：AES-256-GCM，AAD = "waymarktag:sync:v1"。
 */
@Service
public class SyncDataService {

    private static final String ALGORITHM = "AES-256-GCM";
    private static final int IV_LENGTH = 12;
    private static final int MAX_NAME_LENGTH = 32;
    private static final int MAX_KEY_LENGTH = 64;
    private static final int MAX_URL_LENGTH = 2048;
    private static final int MAX_FOLDER_DEPTH = 12;
    private static final int MAX_NOTES = 200;
    private static final int MAX_NOTE_TITLE_LENGTH = 128;
    private static final int MAX_NOTE_CONTENT_LENGTH = 20000;
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    private final UserDataRepository repository;
    private final CryptoService crypto;
    private final ObjectMapper objectMapper;
    private final WaymarkTagProperties properties;

    public SyncDataService(UserDataRepository repository,
                           CryptoService crypto,
                           ObjectMapper objectMapper,
                           WaymarkTagProperties properties) {
        this.repository = repository;
        this.crypto = crypto;
        this.objectMapper = objectMapper;
        this.properties = properties;
    }

    public void assertBodySize(byte[] body) {
        if (body != null && body.length > properties.getSync().getMaxBodyBytes()) {
            throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "body_too_large", "请求体过大");
        }
    }

    /** 解析并校验 PUT 请求体中的加密信封。 */
    public SyncEnvelope parseEnvelope(byte[] body) {
        if (body == null || body.length == 0) {
            throw badRequest("请求体不能为空");
        }
        assertBodySize(body);
        SyncEnvelope envelope;
        try {
            envelope = objectMapper.readValue(body, SyncEnvelope.class);
        } catch (Exception e) {
            throw badRequest("请求体不是有效的 JSON 信封");
        }
        if (envelope == null) {
            throw badRequest("请求体不是有效的 JSON 信封");
        }
        if (envelope.v() != 1) {
            throw badRequest("不支持的协议版本");
        }
        if (!ALGORITHM.equals(envelope.alg())) {
            throw badRequest("不支持的加密算法");
        }
        byte[] iv = decodeBase64(envelope.iv());
        if (iv == null || iv.length != IV_LENGTH) {
            throw badRequest("iv 必须是 12 字节的 Base64");
        }
        byte[] ciphertext = decodeBase64(envelope.ct());
        if (ciphertext == null || ciphertext.length < 16 || ciphertext.length > properties.getSync().getMaxBodyBytes()) {
            throw badRequest("密文长度无效");
        }
        return envelope;
    }

    /** 用请求 Token 派生的 encKey 解密信封，返回明文 JSON 字节。 */
    public byte[] decryptPayload(byte[] encKey, SyncEnvelope envelope) {
        byte[] iv = Base64.getDecoder().decode(envelope.iv());
        byte[] ciphertext = Base64.getDecoder().decode(envelope.ct());
        try {
            return crypto.decrypt(encKey, iv, ciphertext);
        } catch (IllegalArgumentException e) {
            throw badRequest("数据解密失败（Token 不匹配或密文已损坏）");
        }
    }

    /** 解析明文 JSON，并按扩展端相同的约束校验 / 规整。 */
    public DataPayload parsePayload(byte[] plaintext) {
        DataPayload raw;
        try {
            raw = objectMapper.readValue(plaintext, DataPayload.class);
        } catch (Exception e) {
            throw badRequest("解密后的内容不是有效的数据 JSON");
        }
        return normalize(raw);
    }

    /** 用结构化表整体替换该用户的数据（事务内完成）。 */
    @Transactional
    public void save(long userId, DataPayload payload) {
        repository.replaceUserData(userId, payload);
    }

    /** 从结构化表组装明文 JSON；该用户没有任何分页时返回 empty（GET 返回 404）。 */
    public Optional<byte[]> loadPayloadJson(long userId) {
        if (!repository.hasPages(userId)) {
            return Optional.empty();
        }
        UserPrefs prefs = repository.loadPrefs(userId).orElse(new UserPrefs(3, "light", "google"));
        List<PageRow> pages = repository.loadPages(userId);
        List<NodeRow> nodes = repository.loadNodes(userId);
        List<LinkRow> links = repository.loadLinks(userId);
        List<NoteRow> noteRows = repository.loadNotes(userId);

        Map<Long, List<NodeRow>> childrenByParent = new HashMap<>();
        for (NodeRow node : nodes) {
            if (node.parentId() != null) {
                childrenByParent.computeIfAbsent(node.parentId(), key -> new ArrayList<>()).add(node);
            }
        }
        Map<Long, List<LinkRow>> linksByNode = new HashMap<>();
        for (LinkRow link : links) {
            linksByNode.computeIfAbsent(link.nodeId(), key -> new ArrayList<>()).add(link);
        }

        List<DataPayload.Page> outPages = new ArrayList<>();
        for (PageRow page : pages) {
            List<DataPayload.Node> items = new ArrayList<>();
            for (NodeRow node : nodes) {
                if (node.pageId() == page.id() && node.parentId() == null) {
                    items.add(toNode(node, childrenByParent, linksByNode));
                }
            }
            outPages.add(new DataPayload.Page(page.pageKey(), page.name(), items));
        }

        List<DataPayload.Note> outNotes = new ArrayList<>();
        if (noteRows != null) {
            for (NoteRow note : noteRows) {
                outNotes.add(new DataPayload.Note(note.noteKey(), note.title(), note.content(), note.updatedAt()));
            }
        }

        DataPayload payload = new DataPayload(prefs.dataVersion(), prefs.theme(), prefs.engine(), outPages, outNotes);
        try {
            return Optional.of(objectMapper.writeValueAsBytes(payload));
        } catch (Exception e) {
            throw new IllegalStateException("组装同步数据失败", e);
        }
    }

    /** 把明文 JSON 加密成响应信封（新随机 iv，内容与 PUT 请求体格式一致）。 */
    public SyncEnvelope encryptPayload(byte[] encKey, byte[] plaintext) {
        byte[] iv = new byte[IV_LENGTH];
        SECURE_RANDOM.nextBytes(iv);
        byte[] ciphertext = crypto.encrypt(encKey, iv, plaintext);
        Base64.Encoder encoder = Base64.getEncoder();
        return new SyncEnvelope(1, ALGORITHM, encoder.encodeToString(iv), encoder.encodeToString(ciphertext));
    }

    private DataPayload.Node toNode(NodeRow row,
                                    Map<Long, List<NodeRow>> childrenByParent,
                                    Map<Long, List<LinkRow>> linksByNode) {
        if ("folder".equals(row.nodeType())) {
            List<DataPayload.Node> children = new ArrayList<>();
            for (NodeRow child : childrenByParent.getOrDefault(row.id(), List.of())) {
                children.add(toNode(child, childrenByParent, linksByNode));
            }
            return new DataPayload.Node(row.nodeKey(), "folder", row.name(), children, null);
        }
        List<DataPayload.Link> nodeLinks = new ArrayList<>();
        for (LinkRow link : linksByNode.getOrDefault(row.id(), List.of())) {
            nodeLinks.add(new DataPayload.Link(link.label(), link.url()));
        }
        return new DataPayload.Node(row.nodeKey(), "site", row.name(), null, nodeLinks);
    }

    /* ---------- 校验 / 规整（与扩展端 schema.js 的 sanitize 约束一致） ---------- */

    private DataPayload normalize(DataPayload raw) {
        if (raw == null || raw.pages() == null || raw.pages().isEmpty()) {
            throw badRequest("pages 不能为空");
        }
        int version = raw.version() != null && raw.version() > 0
                ? Math.min(raw.version(), Short.MAX_VALUE)
                : 3;
        String theme = "dark".equals(raw.theme()) ? "dark" : "light";
        String engine = "baidu".equals(raw.engine()) ? "baidu" : "google";

        Set<String> pageKeys = new HashSet<>();
        Set<String> nodeKeys = new HashSet<>();
        List<DataPayload.Page> pages = new ArrayList<>();
        for (int i = 0; i < raw.pages().size(); i += 1) {
            DataPayload.Page page = raw.pages().get(i);
            String at = "pages[" + i + "]";
            if (page == null) {
                throw badRequest(at + " 不能为空");
            }
            String id = requireKey(page.id(), at + ".id");
            if (!pageKeys.add(id)) {
                throw badRequest("分页 id 重复: " + id);
            }
            String name = normalizeName(page.name(), "分页", at + ".name");
            pages.add(new DataPayload.Page(id, name,
                    normalizeItems(page.items(), 0, at + ".items", nodeKeys)));
        }
        return new DataPayload(version, theme, engine, pages, normalizeNotes(raw.notes()));
    }

    private List<DataPayload.Note> normalizeNotes(List<DataPayload.Note> notes) {
        if (notes == null) {
            return List.of();
        }
        if (notes.size() > MAX_NOTES) {
            throw badRequest("便签数量超过 " + MAX_NOTES);
        }
        Set<String> noteKeys = new HashSet<>();
        List<DataPayload.Note> out = new ArrayList<>();
        for (int i = 0; i < notes.size(); i += 1) {
            DataPayload.Note note = notes.get(i);
            String at = "notes[" + i + "]";
            if (note == null) {
                throw badRequest(at + " 不能为空");
            }
            String id = requireKey(note.id(), at + ".id");
            if (!noteKeys.add(id)) {
                throw badRequest("便签 id 重复: " + id);
            }
            String title = note.title() == null ? "" : note.title();
            if (title.length() > MAX_NOTE_TITLE_LENGTH) {
                throw badRequest(at + ".title 超过 " + MAX_NOTE_TITLE_LENGTH + " 个字符");
            }
            String content = note.content() == null ? "" : note.content();
            if (content.length() > MAX_NOTE_CONTENT_LENGTH) {
                throw badRequest(at + ".content 超过 " + MAX_NOTE_CONTENT_LENGTH + " 个字符");
            }
            long updatedAt = note.updatedAt() == null || note.updatedAt() <= 0
                    ? System.currentTimeMillis()
                    : note.updatedAt();
            out.add(new DataPayload.Note(id, title, content, updatedAt));
        }
        return out;
    }

    private List<DataPayload.Node> normalizeItems(List<DataPayload.Node> items, int depth,
                                                  String field, Set<String> nodeKeys) {
        if (items == null) {
            return List.of();
        }
        if (depth > MAX_FOLDER_DEPTH) {
            throw badRequest(field + " 文件夹嵌套超过 " + MAX_FOLDER_DEPTH + " 层");
        }
        List<DataPayload.Node> out = new ArrayList<>();
        for (int i = 0; i < items.size(); i += 1) {
            DataPayload.Node node = items.get(i);
            String at = field + "[" + i + "]";
            if (node == null) {
                throw badRequest(at + " 不能为空");
            }
            String id = requireKey(node.id(), at + ".id");
            if (!nodeKeys.add(id)) {
                throw badRequest("节点 id 重复: " + id);
            }
            String name = normalizeName(node.name(), null, at + ".name");
            if ("folder".equals(node.type())) {
                out.add(new DataPayload.Node(id, "folder", name,
                        normalizeItems(node.items(), depth + 1, at + ".items", nodeKeys), null));
            } else {
                List<DataPayload.Link> links = normalizeLinks(node.links(), at + ".links");
                if (links.isEmpty()) {
                    throw badRequest(at + " 网站节点至少需要一个链接");
                }
                out.add(new DataPayload.Node(id, "site", name, null, links));
            }
        }
        return out;
    }

    private List<DataPayload.Link> normalizeLinks(List<DataPayload.Link> links, String field) {
        if (links == null) {
            return List.of();
        }
        List<DataPayload.Link> out = new ArrayList<>();
        for (int i = 0; i < links.size(); i += 1) {
            DataPayload.Link link = links.get(i);
            String at = field + "[" + i + "]";
            if (link == null) {
                throw badRequest(at + " 不能为空");
            }
            String url = link.url() == null ? "" : link.url().trim();
            if (url.isEmpty() || url.length() > MAX_URL_LENGTH) {
                throw badRequest(at + ".url 长度必须为 1~" + MAX_URL_LENGTH);
            }
            String label = link.label() == null ? "" : link.label().trim();
            if (label.length() > MAX_NAME_LENGTH) {
                throw badRequest(at + ".label 超过 " + MAX_NAME_LENGTH + " 个字符");
            }
            out.add(new DataPayload.Link(label, url));
        }
        return out;
    }

    private static String requireKey(String value, String field) {
        if (value == null || value.trim().isEmpty()) {
            throw badRequest(field + " 不能为空");
        }
        String trimmed = value.trim();
        if (trimmed.length() > MAX_KEY_LENGTH) {
            throw badRequest(field + " 超过 " + MAX_KEY_LENGTH + " 个字符");
        }
        return trimmed;
    }

    private static String normalizeName(String value, String fallback, String field) {
        String trimmed = value == null ? "" : value.trim();
        if (trimmed.isEmpty()) {
            if (fallback == null) {
                throw badRequest(field + " 不能为空");
            }
            trimmed = fallback;
        }
        if (trimmed.length() > MAX_NAME_LENGTH) {
            throw badRequest(field + " 超过 " + MAX_NAME_LENGTH + " 个字符");
        }
        return trimmed;
    }

    private static byte[] decodeBase64(String value) {
        if (value == null || value.isEmpty()) {
            return null;
        }
        try {
            return Base64.getDecoder().decode(value);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private static ApiException badRequest(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_body", message);
    }
}
