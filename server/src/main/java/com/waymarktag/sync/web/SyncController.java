package com.waymarktag.sync.web;

import com.waymarktag.sync.auth.AuthResult;
import com.waymarktag.sync.auth.RequestAuthenticator;
import com.waymarktag.sync.auth.SyncUser;
import com.waymarktag.sync.crypto.CryptoService;
import com.waymarktag.sync.repo.ToolbarPermissionRepository;
import com.waymarktag.sync.service.DataPayload;
import com.waymarktag.sync.service.SyncDataService;
import com.waymarktag.sync.service.SyncEnvelope;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/waymarktag")
public class SyncController {

    private static final Logger log = LoggerFactory.getLogger(SyncController.class);
    private static final byte[] EMPTY_BODY = new byte[0];

    private final RequestAuthenticator authenticator;
    private final SyncDataService dataService;
    private final CryptoService crypto;
    private final ToolbarPermissionRepository toolbarPermissions;

    public SyncController(RequestAuthenticator authenticator,
                          SyncDataService dataService,
                          CryptoService crypto,
                          ToolbarPermissionRepository toolbarPermissions) {
        this.authenticator = authenticator;
        this.dataService = dataService;
        this.crypto = crypto;
        this.toolbarPermissions = toolbarPermissions;
    }

    /** 当前 Token 对应的用户名、角色与工具栏权限（wmt_toolbar_permission）。 */
    @GetMapping("/profile")
    public ProfileResponse profile(HttpServletRequest request) {
        AuthResult auth = authenticator.authenticate(request, "GET", CryptoService.PROFILE_PATH, EMPTY_BODY);
        SyncUser user = auth.user();
        String role = ToolbarPermissionRepository.normalizeRole(user.role());
        return new ProfileResponse(
                user.username(),
                role,
                toolbarPermissions.findPermissions(role, ToolbarPermissionRepository.TYPE_TOOLBAR));
    }

    @GetMapping("/data")
    public ResponseEntity<?> getData(HttpServletRequest request) {
        AuthResult auth = authenticator.authenticate(request, "GET", CryptoService.DATA_PATH, EMPTY_BODY);
        Optional<byte[]> found = dataService.loadPayloadJson(auth.user().id());
        if (found.isEmpty()) {
            log.info("GET 同步数据 userId={} 结果=无数据", auth.user().id());
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(new ErrorResponse("not_found", "该用户还没有保存过数据"));
        }
        log.info("GET 同步数据 userId={} bytes={}", auth.user().id(), found.get().length);
        SyncEnvelope envelope = dataService.encryptPayload(auth.encKey(), found.get());
        String timestamp = Long.toString(Instant.now().getEpochSecond());
        String signature = crypto.hmacSha256Hex(
                CryptoService.fromHex(auth.user().macKeyHex()),
                crypto.responseSignString(CryptoService.DATA_PATH, timestamp, envelope.iv(), envelope.ct()));
        return ResponseEntity.ok(new SyncResponse(
                1,
                envelope.iv(),
                envelope.ct(),
                Long.parseLong(timestamp),
                signature));
    }

    @PutMapping("/data")
    public ResponseEntity<Void> putData(HttpServletRequest request,
                                        @RequestBody(required = false) byte[] body) {
        byte[] raw = body == null ? EMPTY_BODY : body;
        dataService.assertBodySize(raw);
        AuthResult auth = authenticator.authenticate(request, "PUT", CryptoService.DATA_PATH, raw);
        SyncEnvelope envelope = dataService.parseEnvelope(raw);
        byte[] plaintext = dataService.decryptPayload(auth.encKey(), envelope);
        DataPayload payload = dataService.parsePayload(plaintext);
        dataService.save(auth.user().id(), payload);
        log.info("PUT 同步数据 userId={} pages={} bytes={}", auth.user().id(), payload.pages().size(), plaintext.length);
        return ResponseEntity.noContent().build();
    }
}
