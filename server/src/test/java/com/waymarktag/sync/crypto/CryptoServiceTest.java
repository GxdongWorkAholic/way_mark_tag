package com.waymarktag.sync.crypto;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.util.HexFormat;
import org.junit.jupiter.api.Test;

class CryptoServiceTest {

    private static final String TOKEN = "test-token-for-vector-0123456789abcdef";
    private final CryptoService crypto = new CryptoService();

    // 向量由 Node 的 node:crypto 按扩展端同一算法生成，保证前后端一致
    @Test
    void derivesKeysSameAsClient() {
        byte[] tokenBytes = TOKEN.getBytes(StandardCharsets.UTF_8);
        assertEquals("f3334c97b4927b785fb688a7f7008a20f4805e81638d8cf01dc069debce961df",
                crypto.sha256Hex(TOKEN));
        assertEquals("cb7c39a21f9cc63dd665c1bbbc6ef79ade57bbfee6c0a7c82fc7442cbb7a2357",
                HexFormat.of().formatHex(crypto.deriveKey(tokenBytes, CryptoService.ENC_LABEL)));
        assertEquals("f4e8caf923938a153aacf71d768e4c06a9b6d4be76680cd1e899f8b37c94de72",
                HexFormat.of().formatHex(crypto.deriveKey(tokenBytes, CryptoService.MAC_LABEL)));
    }

    @Test
    void signsRequestSameAsClient() {
        String expectedBodyHash = "24466f368343e7f19ff9812f46cd548b45100e1dd244815a5549c2c853b331dd";
        byte[] body = "{\"hello\":\"世界\"}".getBytes(StandardCharsets.UTF_8);
        assertEquals(expectedBodyHash, crypto.sha256Hex(body));

        String signString = crypto.requestSignString("PUT", CryptoService.DATA_PATH, "1700000000", "nonce-0123456789abcdef", body);
        assertEquals("b4bf0b54bad488c089771105b668355da8f4a9f8d2e8fc97522d98739aa2c9d7",
                hmacWithTestMacKey(signString));

        byte[] macKey = crypto.deriveKey(TOKEN.getBytes(StandardCharsets.UTF_8), CryptoService.MAC_LABEL);
        assertTrue(crypto.verify(macKey, signString,
                "b4bf0b54bad488c089771105b668355da8f4a9f8d2e8fc97522d98739aa2c9d7"));
        assertFalse(crypto.verify(macKey, signString,
                "0000000000000000000000000000000000000000000000000000000000000000"));
        assertFalse(crypto.verify(macKey, signString, "not-hex"));
    }

    @Test
    void signsResponseSameAsClient() {
        String signString = crypto.responseSignString(CryptoService.DATA_PATH, "1700000001", "aXY=", "Y3Q=");
        assertEquals("6cbc4fd4cda0942028ac77dd19c05e035dd8d15c409895bbfc12a6117f0fc7bd",
                hmacWithTestMacKey(signString));
    }

    @Test
    void encryptsAndDecryptsAesGcmRoundTrip() {
        byte[] key = crypto.deriveKey(TOKEN.getBytes(StandardCharsets.UTF_8), CryptoService.ENC_LABEL);
        byte[] iv = {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11};
        byte[] plaintext = "{\"pages\":[{\"id\":\"p1\"}]}".getBytes(StandardCharsets.UTF_8);

        byte[] ciphertext = crypto.encrypt(key, iv, plaintext);
        assertEquals(plaintext.length + 16, ciphertext.length);
        org.junit.jupiter.api.Assertions.assertArrayEquals(plaintext, crypto.decrypt(key, iv, ciphertext));

        byte[] tampered = ciphertext.clone();
        tampered[0] ^= 1;
        org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class,
                () -> crypto.decrypt(key, iv, tampered));
    }

    private String hmacWithTestMacKey(String message) {
        byte[] tokenBytes = TOKEN.getBytes(StandardCharsets.UTF_8);
        byte[] macKey = crypto.deriveKey(tokenBytes, CryptoService.MAC_LABEL);
        return crypto.hmacSha256Hex(macKey, message);
    }
}
