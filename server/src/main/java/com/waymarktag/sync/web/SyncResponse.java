package com.waymarktag.sync.web;

/**
 * GET /api/waymarktag/data 成功响应。sig = HMAC-SHA256(macKey, "RESP\\n/api/waymarktag/data\\n<ts>\\n<iv>\\n<ct>")
 */
public record SyncResponse(int v, String iv, String ct, long ts, String sig) {
}
