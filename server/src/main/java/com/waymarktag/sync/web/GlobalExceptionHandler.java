package com.waymarktag.sync.web;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.apache.catalina.connector.ClientAbortException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.resource.NoResourceFoundException;

@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    @ExceptionHandler(ApiException.class)
    public ResponseEntity<ErrorResponse> handleApiException(ApiException e) {
        log.warn("请求被拒绝 status={} code={} message={}", e.getStatus().value(), e.getCode(), e.getMessage());
        return ResponseEntity.status(e.getStatus()).body(new ErrorResponse(e.getCode(), e.getMessage()));
    }

    /**
     * 未知路径（如外网扫描器探测 /api/v1/.env 等）：只返回 404，不打印 ERROR 堆栈。
     * 本服务只有 /api/waymarktag/** 接口，其余路径一律不存在。
     */
    @ExceptionHandler(NoResourceFoundException.class)
    public ResponseEntity<ErrorResponse> handleNotFound(NoResourceFoundException e, HttpServletRequest request) {
        log.info("忽略未知路径请求 method={} path={} client={}",
                request.getMethod(), request.getRequestURI(), request.getRemoteAddr());
        return ResponseEntity.status(HttpStatus.NOT_FOUND)
                .body(new ErrorResponse("not_found", "请求的接口不存在"));
    }

    /**
     * 客户端（浏览器 / Caddy / 扫描器）在响应写完前主动断开连接，Tomcat 会抛 ClientAbortException。
     * 这不是服务端故障，直接忽略，不再打印 ERROR 堆栈。
     */
    @ExceptionHandler(ClientAbortException.class)
    public void handleClientAbort(ClientAbortException e) {
        log.debug("客户端提前断开连接，忽略响应写出失败：{}", e.getMessage());
    }

    @ExceptionHandler(IOException.class)
    public ResponseEntity<ErrorResponse> handleIoException(IOException e, HttpServletRequest request) {
        String message = e.getMessage();
        if (message != null && (message.contains("Broken pipe") || message.contains("Connection reset"))) {
            log.debug("客户端提前断开连接，忽略响应写出失败：{} path={}", message, request.getRequestURI());
            return null;
        }
        log.error("处理请求失败", e);
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(new ErrorResponse("internal_error", "服务器内部错误"));
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ErrorResponse> handleUnexpected(Exception e) {
        log.error("处理请求失败", e);
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(new ErrorResponse("internal_error", "服务器内部错误"));
    }
}
