package com.waymarktag.sync.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * 接口白名单：后端只放行自己开发的两个接口
 *   GET/PUT/OPTIONS /api/waymarktag/data
 *   GET/OPTIONS     /api/waymarktag/profile
 * 其他路径（扫描器探测的 /api/v1/.env、/actuator、/ 等）不进入 Spring MVC，直接返回 404 JSON。
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class ApiPathFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(ApiPathFilter.class);

    private static final Map<String, Set<String>> ALLOWED = Map.of(
            "/api/waymarktag/data", Set.of("GET", "PUT", "OPTIONS"),
            "/api/waymarktag/profile", Set.of("GET", "OPTIONS"));

    private static final byte[] NOT_FOUND_BODY =
            "{\"error\":\"not_found\",\"message\":\"请求的接口不存在\"}".getBytes(StandardCharsets.UTF_8);

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String path = request.getRequestURI();
        String contextPath = request.getContextPath();
        if (contextPath != null && !contextPath.isEmpty() && path.startsWith(contextPath)) {
            path = path.substring(contextPath.length());
        }

        Set<String> methods = ALLOWED.get(path);
        if (methods != null && methods.contains(request.getMethod())) {
            chain.doFilter(request, response);
            return;
        }

        String client = request.getHeader("X-Forwarded-For");
        if (client == null || client.isBlank()) {
            client = request.getRemoteAddr();
        }
        log.info("拒绝未知请求 method={} path={} client={}", request.getMethod(), path, client);

        response.setStatus(HttpServletResponse.SC_NOT_FOUND);
        response.setContentType("application/json;charset=UTF-8");
        response.setContentLength(NOT_FOUND_BODY.length);
        response.getOutputStream().write(NOT_FOUND_BODY);
    }
}
