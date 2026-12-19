package com.waymarktag.sync.config;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * 允许浏览器扩展页面（chrome-extension:// / moz-extension://）跨域调用同步接口，
 * 这样扩展不需要在 manifest 里申请任何 host 权限，只需要 storage。
 * 鉴权使用请求头里的 Bearer Token 而不是 Cookie，不启用 allowCredentials。
 */
@Configuration
public class CorsConfig implements WebMvcConfigurer {

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        registry.addMapping("/api/**")
                .allowedOrigins("*")
                .allowedMethods("GET", "PUT", "OPTIONS")
                .allowedHeaders(
                        "Authorization",
                        "Content-Type",
                        "X-WM-Timestamp",
                        "X-WM-Nonce",
                        "X-WM-Signature")
                .maxAge(600);
    }
}
