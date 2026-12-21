package com.waymarktag.sync.service;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.waymarktag.sync.config.WaymarkTagProperties;
import com.waymarktag.sync.crypto.CryptoService;
import com.waymarktag.sync.repo.UserDataRepository;
import com.waymarktag.sync.repo.UserDataRepository.LinkRow;
import com.waymarktag.sync.repo.UserDataRepository.NodeRow;
import com.waymarktag.sync.repo.UserDataRepository.NoteRow;
import com.waymarktag.sync.repo.UserDataRepository.PageRow;
import com.waymarktag.sync.repo.UserDataRepository.UserPrefs;
import com.waymarktag.sync.web.ApiException;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@ExtendWith(MockitoExtension.class)
class SyncDataServiceTest {

    private static final long USER_ID = 7L;
    private static final String TOKEN = "test-token-for-vector-0123456789abcdef";

    @Mock
    private UserDataRepository repository;

    private final JsonMapper objectMapper = JsonMapper.builder().build();
    private final CryptoService crypto = new CryptoService();
    private final byte[] encKey;

    private SyncDataService service;

    SyncDataServiceTest() {
        encKey = crypto.deriveKey(TOKEN.getBytes(StandardCharsets.UTF_8), CryptoService.ENC_LABEL);
    }

    @BeforeEach
    void setUp() {
        service = new SyncDataService(repository, crypto, objectMapper, new WaymarkTagProperties());
    }

    @Test
    void envelopeRoundTripDecryptsBackToPlaintext() {
        byte[] plaintext = "{\"version\":3,\"pages\":[]}".getBytes(StandardCharsets.UTF_8);

        SyncEnvelope envelope = service.encryptPayload(encKey, plaintext);
        assertEquals(1, envelope.v());
        assertEquals("AES-256-GCM", envelope.alg());
        assertEquals(12, Base64.getDecoder().decode(envelope.iv()).length);

        byte[] rawEnvelope = objectMapper.writeValueAsBytes(envelope);
        SyncEnvelope parsed = service.parseEnvelope(rawEnvelope);
        assertArrayEquals(plaintext, service.decryptPayload(encKey, parsed));
    }

    @Test
    void decryptWithWrongKeyReturnsBadRequest() {
        SyncEnvelope envelope = service.encryptPayload(encKey, "hello".getBytes(StandardCharsets.UTF_8));
        byte[] otherKey = crypto.deriveKey("another-token".getBytes(StandardCharsets.UTF_8), CryptoService.ENC_LABEL);

        ApiException error = assertThrows(ApiException.class,
                () -> service.decryptPayload(otherKey, envelope));
        assertEquals(400, error.getStatus().value());
    }

    @Test
    void parseEnvelopeRejectsBadAlgorithmAndIv() {
        String badAlg = "{\"v\":1,\"alg\":\"AES-128-CBC\",\"iv\":\"AAAAAAAAAAAAAAAA\",\"ct\":\"AAAAAAAAAAAAAAAAAAAAAA==\"}";
        String badIv = "{\"v\":1,\"alg\":\"AES-256-GCM\",\"iv\":\"AAAA\",\"ct\":\"AAAAAAAAAAAAAAAAAAAAAA==\"}";

        assertThrows(ApiException.class, () -> service.parseEnvelope(badAlg.getBytes(StandardCharsets.UTF_8)));
        assertThrows(ApiException.class, () -> service.parseEnvelope(badIv.getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void parsePayloadNormalizesThemeEngineAndRejectsInvalidNodes() {
        String json = """
                {
                  "version": 4,
                  "theme": "dark",
                  "engine": "unknown",
                  "pages": [
                    {
                      "id": "p1",
                      "name": " 日常 ",
                      "items": [
                        {
                          "id": "f1",
                          "type": "folder",
                          "name": "工具",
                          "items": [
                            { "id": "s1", "type": "site", "name": "示例", "links": [{ "label": " 官网 ", "url": " https://example.com " }] }
                          ]
                        }
                      ]
                    }
                  ],
                  "notes": [
                    { "id": "n1", "title": " 购物清单 ", "content": "牛奶\\n鸡蛋", "updatedAt": 1700000000000 }
                  ]
                }
                """;
        DataPayload payload = service.parsePayload(json.getBytes(StandardCharsets.UTF_8));

        assertEquals(4, payload.version());
        assertEquals("dark", payload.theme());
        assertEquals("google", payload.engine());
        assertEquals("日常", payload.pages().get(0).name());
        DataPayload.Node folder = payload.pages().get(0).items().get(0);
        assertEquals("folder", folder.type());
        DataPayload.Link link = folder.items().get(0).links().get(0);
        assertEquals("官网", link.label());
        assertEquals("https://example.com", link.url());

        assertEquals(1, payload.notes().size());
        DataPayload.Note note = payload.notes().get(0);
        assertEquals("n1", note.id());
        assertEquals(" 购物清单 ", note.title());
        assertEquals("牛奶\n鸡蛋", note.content());
        assertEquals(1700000000000L, note.updatedAt());

        String emptyPages = "{\"pages\":[]}";
        String siteWithoutLinks = "{\"pages\":[{\"id\":\"p1\",\"name\":\"p\",\"items\":[{\"id\":\"s1\",\"type\":\"site\",\"name\":\"s\",\"links\":[]}]}]}";
        String duplicateNode = "{\"pages\":[{\"id\":\"p1\",\"name\":\"p\",\"items\":["
                + "{\"id\":\"s1\",\"type\":\"site\",\"name\":\"a\",\"links\":[{\"label\":\"l\",\"url\":\"https://a\"}]},"
                + "{\"id\":\"s1\",\"type\":\"site\",\"name\":\"b\",\"links\":[{\"label\":\"l\",\"url\":\"https://b\"}]}]}]}";

        assertThrows(ApiException.class, () -> service.parsePayload(emptyPages.getBytes(StandardCharsets.UTF_8)));
        assertThrows(ApiException.class, () -> service.parsePayload(siteWithoutLinks.getBytes(StandardCharsets.UTF_8)));
        assertThrows(ApiException.class, () -> service.parsePayload(duplicateNode.getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void loadPayloadJsonAssemblesTreeFromStructuredTables() throws Exception {
        when(repository.hasPages(USER_ID)).thenReturn(true);
        when(repository.loadPrefs(USER_ID)).thenReturn(Optional.of(new UserPrefs(3, "dark", "baidu")));
        when(repository.loadPages(USER_ID)).thenReturn(List.of(new PageRow(100L, "p1", "日常")));
        when(repository.loadNodes(USER_ID)).thenReturn(List.of(
                new NodeRow(10L, 100L, null, "f1", "folder", "工具"),
                new NodeRow(11L, 100L, 10L, "s1", "site", "示例"),
                new NodeRow(12L, 100L, null, "s2", "site", "直接站点")));
        when(repository.loadLinks(USER_ID)).thenReturn(List.of(
                new LinkRow(11L, "官网", "https://example.com"),
                new LinkRow(12L, "博客", "https://blog.example.com")));
        when(repository.loadNotes(USER_ID)).thenReturn(List.of(
                new NoteRow("n1", "随手记", "买牛奶", 1700000000000L)));

        Optional<byte[]> loaded = service.loadPayloadJson(USER_ID);

        assertTrue(loaded.isPresent());
        JsonNode root = objectMapper.readTree(loaded.get());
        assertEquals(3, root.get("version").asInt());
        assertEquals("dark", root.get("theme").asString());
        assertEquals("baidu", root.get("engine").asString());
        JsonNode page = root.get("pages").get(0);
        assertEquals("p1", page.get("id").asString());
        assertEquals("日常", page.get("name").asString());
        JsonNode items = page.get("items");
        assertEquals(2, items.size());
        assertEquals("folder", items.get(0).get("type").asString());
        JsonNode nested = items.get(0).get("items").get(0);
        assertEquals("s1", nested.get("id").asString());
        assertEquals("https://example.com", nested.get("links").get(0).get("url").asString());
        assertEquals("官网", nested.get("links").get(0).get("label").asString());
        assertEquals("s2", items.get(1).get("id").asString());
        assertEquals("https://blog.example.com", items.get(1).get("links").get(0).get("url").asString());

        JsonNode notes = root.get("notes");
        assertEquals(1, notes.size());
        assertEquals("n1", notes.get(0).get("id").asString());
        assertEquals("随手记", notes.get(0).get("title").asString());
        assertEquals("买牛奶", notes.get(0).get("content").asString());
        assertEquals(1700000000000L, notes.get(0).get("updatedAt").asLong());
    }

    @Test
    void loadPayloadJsonReturnsEmptyWhenUserHasNoPages() {
        when(repository.hasPages(USER_ID)).thenReturn(false);

        assertTrue(service.loadPayloadJson(USER_ID).isEmpty());
        assertFalse(service.loadPayloadJson(USER_ID).isPresent());
    }

    @Test
    void parsePayloadNormalizesNotesAndRejectsDuplicates() {
        String json = "{\"pages\":[{\"id\":\"p1\",\"name\":\"p\",\"items\":[]}],"
                + "\"notes\":[{\"id\":\"n1\",\"content\":\"hi\"}]}";
        DataPayload payload = service.parsePayload(json.getBytes(StandardCharsets.UTF_8));
        assertEquals(1, payload.notes().size());
        assertEquals("hi", payload.notes().get(0).content());
        assertTrue(payload.notes().get(0).updatedAt() != null && payload.notes().get(0).updatedAt() > 0);

        String duplicate = "{\"pages\":[{\"id\":\"p1\",\"name\":\"p\",\"items\":[]}],"
                + "\"notes\":[{\"id\":\"n1\"},{\"id\":\"n1\"}]}";
        assertThrows(ApiException.class, () -> service.parsePayload(duplicate.getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void saveReplacesStructuredDataWithNormalizedPayload() {
        String json = """
                {"version":3,"theme":"light","engine":"google","pages":[{"id":"p1","name":"日常","items":[]}]}
                """;
        DataPayload payload = service.parsePayload(json.getBytes(StandardCharsets.UTF_8));

        service.save(USER_ID, payload);

        ArgumentCaptor<DataPayload> captor = ArgumentCaptor.forClass(DataPayload.class);
        verify(repository).replaceUserData(org.mockito.ArgumentMatchers.eq(USER_ID), captor.capture());
        assertEquals("p1", captor.getValue().pages().get(0).id());
    }
}
