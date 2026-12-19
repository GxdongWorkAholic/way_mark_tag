package com.waymarktag.sync.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "waymarktag")
public class WaymarkTagProperties {

    private final Auth auth = new Auth();
    private final Sync sync = new Sync();

    public Auth getAuth() {
        return auth;
    }

    public Sync getSync() {
        return sync;
    }

    public static class Auth {

        private long maxClockSkewSeconds = 300;
        private long nonceTtlSeconds = 600;
        private int rateLimitPerMinute = 120;

        public long getMaxClockSkewSeconds() {
            return maxClockSkewSeconds;
        }

        public void setMaxClockSkewSeconds(long maxClockSkewSeconds) {
            this.maxClockSkewSeconds = maxClockSkewSeconds;
        }

        public long getNonceTtlSeconds() {
            return nonceTtlSeconds;
        }

        public void setNonceTtlSeconds(long nonceTtlSeconds) {
            this.nonceTtlSeconds = nonceTtlSeconds;
        }

        public int getRateLimitPerMinute() {
            return rateLimitPerMinute;
        }

        public void setRateLimitPerMinute(int rateLimitPerMinute) {
            this.rateLimitPerMinute = rateLimitPerMinute;
        }
    }

    public static class Sync {

        private int maxBodyBytes = 1024 * 1024;

        public int getMaxBodyBytes() {
            return maxBodyBytes;
        }

        public void setMaxBodyBytes(int maxBodyBytes) {
            this.maxBodyBytes = maxBodyBytes;
        }
    }
}
