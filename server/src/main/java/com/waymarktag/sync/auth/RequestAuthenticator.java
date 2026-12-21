package com.waymarktag.sync.auth;

import com.waymarktag.sync.config.WaymarkTagProperties;
import com.waymarktag.sync.crypto.CryptoService;
import com.waymarktag.sync.repo.UserRepository;
import com.waymarktag.sync.web.ApiException;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.regex.Pattern;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/**
 * 校验 Bearer Token + HMAC 签名 + 时间戳 + Nonce（Redis 防重放）+ 频率限制。
 */
@Component
public class RequestAuthenticator {

    private static final Pattern NONCE_PATTERN = Pattern.compile("^[A-Za-z0-9_-]{16,64}$");
    private static final Pattern HEX64_PATTERN = Pattern.compile("^[0-9a-fA-F]{64}$");

    private final UserRepository users;
    private final CryptoService crypto;
    private final StringRedisTemplate redis;
    private final WaymarkTagProperties properties;

    public RequestAuthenticator(UserRepository users,
                                CryptoService crypto,
                                StringRedisTemplate redis,
                                WaymarkTagProperties properties) {
        this.users = users;
        this.crypto = crypto;
        this.redis = redis;
        this.properties = properties;
    }

    public AuthResult authenticate(HttpServletRequest request, String method, String path, byte[] body) {
        String token = extractBearer(request);
        String timestamp = trimToNull(request.getHeader("X-WM-Timestamp"));
        String nonce = trimToNull(request.getHeader("X-WM-Nonce"));
        String signature = trimToNull(request.getHeader("X-WM-Signature"));
        if (timestamp == null || nonce == null || signature == null) {
            throw unauthorized("缺少签名请求头（X-WM-Timestamp / X-WM-Nonce / X-WM-Signature）");
        }

        long ts;
        try {
            ts = Long.parseLong(timestamp);
        } catch (NumberFormatException e) {
            throw unauthorized("X-WM-Timestamp 格式无效");
        }
        long now = Instant.now().getEpochSecond();
        if (Math.abs(now - ts) > properties.getAuth().getMaxClockSkewSeconds()) {
            throw unauthorized("请求时间戳超出允许范围，请校准客户端时间");
        }
        if (!NONCE_PATTERN.matcher(nonce).matches()) {
            throw unauthorized("X-WM-Nonce 格式无效");
        }
        if (!HEX64_PATTERN.matcher(signature).matches()) {
            throw unauthorized("X-WM-Signature 格式无效");
        }

        SyncUser user = users.findByTokenHash(crypto.sha256Hex(token))
                .orElseThrow(() -> unauthorized("Token 无效"));

        String signString = crypto.requestSignString(method, path, timestamp, nonce, body);
        byte[] macKey = CryptoService.fromHex(user.macKeyHex());
        if (!crypto.verify(macKey, signString, signature.toLowerCase())) {
            throw unauthorized("签名校验失败");
        }

        // 防重放：同一个 Nonce 在时间窗内只能使用一次（Redis SET NX EX）
        String nonceKey = "wmt:nonce:" + user.id() + ":" + nonce;
        Boolean firstUse = redis.opsForValue()
                .setIfAbsent(nonceKey, "1", Duration.ofSeconds(properties.getAuth().getNonceTtlSeconds()));
        if (!Boolean.TRUE.equals(firstUse)) {
            throw unauthorized("请求已过期或重复（Nonce 已被使用）");
        }

        checkRateLimit(user.id(), now);
        // 本次请求携带的 Token 同时用于派生 AES-GCM 密钥（服务端不存 Token，现算现用）
        byte[] encKey = crypto.deriveKey(token.getBytes(StandardCharsets.UTF_8), CryptoService.ENC_LABEL);
        return new AuthResult(user, encKey);
    }

    private void checkRateLimit(long userId, long nowEpochSecond) {
        int limit = properties.getAuth().getRateLimitPerMinute();
        if (limit <= 0) {
            return;
        }
        String key = "wmt:rate:" + userId + ":" + (nowEpochSecond / 60);
        Long count = redis.opsForValue().increment(key);
        // 每次递增都确保设置过期时间：即使上次 INCR 后进程异常没来得及 EXPIRE，也不会留下永不过期的 key
        redis.expire(key, Duration.ofSeconds(120));
        if (count != null && count > limit) {
            throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "rate_limited", "请求过于频繁，请稍后再试");
        }
    }

    private static String extractBearer(HttpServletRequest request) {
        String authorization = request.getHeader("Authorization");
        if (authorization == null || authorization.length() <= 7
                || !authorization.regionMatches(true, 0, "Bearer ", 0, 7)) {
            throw unauthorized("缺少 Authorization: Bearer <token>");
        }
        String token = authorization.substring(7).trim();
        if (token.isEmpty()) {
            throw unauthorized("缺少 Authorization: Bearer <token>");
        }
        return token;
    }

    private static String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static ApiException unauthorized(String message) {
        return new ApiException(HttpStatus.UNAUTHORIZED, "unauthorized", message);
    }
}
