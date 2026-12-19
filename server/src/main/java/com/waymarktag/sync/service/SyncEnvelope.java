package com.waymarktag.sync.service;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/**
 * 加密数据信封，与扩展端约定一致：
 * { "v": 1, "alg": "AES-256-GCM", "iv": "<base64>", "ct": "<base64，密文+16字节认证标签>" }
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record SyncEnvelope(int v, String alg, String iv, String ct) {
}
