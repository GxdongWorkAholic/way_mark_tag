package com.waymarktag.sync.auth;

public record AuthResult(SyncUser user, byte[] encKey) {
}
