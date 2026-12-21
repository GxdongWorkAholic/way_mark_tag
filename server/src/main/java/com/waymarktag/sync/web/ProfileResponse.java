package com.waymarktag.sync.web;

import java.util.List;

/**
 * 当前 Token 对应用户的角色与工具栏权限：
 * { username, role: "user"|"dev"|"admin", permissions: ["resetToken", "stickyNote"] }
 */
public record ProfileResponse(String username, String role, List<String> permissions) {
}
