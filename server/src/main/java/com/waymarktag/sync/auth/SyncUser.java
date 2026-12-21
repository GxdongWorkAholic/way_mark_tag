package com.waymarktag.sync.auth;

public record SyncUser(long id, String username, String tokenHash, String macKeyHex, String role) {
}
