package com.waymarktag.sync.crypto;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.stereotype.Component;

/**
 * 同步协议用到的密钥派生与签名算法，与扩展 src/core/remote.js 一一对应：
 *
 * <pre>
 * tokenHash = hex(SHA-256(token))
 * encKey    = HMAC-SHA256(key = token, msg = "waymarktag:enc:v1")   // AES-256-GCM 加解密，服务端按请求携带的 Token 临时派生
 * macKey    = HMAC-SHA256(key = token, msg = "waymarktag:mac:v1")   // 派生后存库，用于校验签名
 * </pre>
 */
@Component
public class CryptoService {

    public static final String ENC_LABEL = "waymarktag:enc:v1";
    public static final String MAC_LABEL = "waymarktag:mac:v1";
    public static final String DATA_PATH = "/api/waymarktag/data";
    public static final String PROFILE_PATH = "/api/waymarktag/profile";
    public static final String AAD_TEXT = "waymarktag:sync:v1";

    private static final HexFormat HEX = HexFormat.of();
    private static final String HMAC_ALGORITHM = "HmacSHA256";
    private static final String AES_GCM = "AES/GCM/NoPadding";
    private static final int GCM_TAG_BITS = 128;

    public String sha256Hex(String text) {
        return sha256Hex(text.getBytes(StandardCharsets.UTF_8));
    }

    public String sha256Hex(byte[] data) {
        try {
            return HEX.formatHex(MessageDigest.getInstance("SHA-256").digest(data));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 不可用", e);
        }
    }

    public byte[] hmacSha256(byte[] key, byte[] message) {
        try {
            Mac mac = Mac.getInstance(HMAC_ALGORITHM);
            mac.init(new SecretKeySpec(key, HMAC_ALGORITHM));
            return mac.doFinal(message);
        } catch (Exception e) {
            throw new IllegalStateException("HMAC-SHA256 计算失败", e);
        }
    }

    public String hmacSha256Hex(byte[] key, String message) {
        return HEX.formatHex(hmacSha256(key, message.getBytes(StandardCharsets.UTF_8)));
    }

    /** 由 Token 派生指定用途的 32 字节密钥（HMAC-SHA256 作 KDF）。 */
    public byte[] deriveKey(byte[] tokenBytes, String label) {
        return hmacSha256(tokenBytes, label.getBytes(StandardCharsets.UTF_8));
    }

    /** AES-256-GCM 加密，AAD 固定为 waymarktag:sync:v1；返回值 = 密文 + 16 字节认证标签。 */
    public byte[] encrypt(byte[] encKey, byte[] iv, byte[] plaintext) {
        try {
            Cipher cipher = Cipher.getInstance(AES_GCM);
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(encKey, "AES"), new GCMParameterSpec(GCM_TAG_BITS, iv));
            cipher.updateAAD(AAD_TEXT.getBytes(StandardCharsets.UTF_8));
            return cipher.doFinal(plaintext);
        } catch (Exception e) {
            throw new IllegalStateException("AES-GCM 加密失败", e);
        }
    }

    /** AES-256-GCM 解密；密文或认证标签不正确时抛 IllegalArgumentException。 */
    public byte[] decrypt(byte[] encKey, byte[] iv, byte[] ciphertext) {
        try {
            Cipher cipher = Cipher.getInstance(AES_GCM);
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(encKey, "AES"), new GCMParameterSpec(GCM_TAG_BITS, iv));
            cipher.updateAAD(AAD_TEXT.getBytes(StandardCharsets.UTF_8));
            return cipher.doFinal(ciphertext);
        } catch (Exception e) {
            throw new IllegalArgumentException("AES-GCM 解密失败", e);
        }
    }

    /** 请求签名串：METHOD \n PATH \n TIMESTAMP \n NONCE \n hex(SHA-256(body)) */
    public String requestSignString(String method, String path, String timestamp, String nonce, byte[] body) {
        return method + "\n" + path + "\n" + timestamp + "\n" + nonce + "\n" + sha256Hex(body);
    }

    /** 响应签名串：RESP \n PATH \n TIMESTAMP \n IV \n CT */
    public String responseSignString(String path, String timestamp, String ivBase64, String ctBase64) {
        return "RESP\n" + path + "\n" + timestamp + "\n" + ivBase64 + "\n" + ctBase64;
    }

    /** 常量时间比较 HMAC 与客户端签名。 */
    public boolean verify(byte[] macKey, String signString, String signatureHex) {
        if (signatureHex == null || signatureHex.length() != 64) {
            return false;
        }
        byte[] actual;
        try {
            actual = fromHex(signatureHex);
        } catch (IllegalArgumentException e) {
            return false;
        }
        byte[] expected = hmacSha256(macKey, signString.getBytes(StandardCharsets.UTF_8));
        return MessageDigest.isEqual(expected, actual);
    }

    public static byte[] fromHex(String hex) {
        return HEX.parseHex(hex);
    }
}
