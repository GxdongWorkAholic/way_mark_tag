package com.waymarktag.sync;

import static org.junit.jupiter.api.Assertions.assertNotNull;

import com.waymarktag.sync.auth.RequestAuthenticator;
import com.waymarktag.sync.service.SyncDataService;
import com.waymarktag.sync.web.SyncController;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

/**
 * 只验证 Spring 容器装配（Bean 注入、配置绑定），不连接真实 PostgreSQL / Redis。
 */
@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:postgresql://127.0.0.1:1/waymarktag",
        "spring.datasource.username=test",
        "spring.datasource.password=test",
        "spring.data.redis.host=127.0.0.1",
        "spring.data.redis.port=1"
})
class SyncContextTest {

    @Autowired
    private SyncController controller;

    @Autowired
    private SyncDataService dataService;

    @Autowired
    private RequestAuthenticator authenticator;

    @Test
    void contextLoads() {
        assertNotNull(controller);
        assertNotNull(dataService);
        assertNotNull(authenticator);
    }
}
