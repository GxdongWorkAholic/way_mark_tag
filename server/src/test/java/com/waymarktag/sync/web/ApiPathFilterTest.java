package com.waymarktag.sync.web;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class ApiPathFilterTest {

    private final ApiPathFilter filter = new ApiPathFilter();

    @Test
    void allowsOnlyOurEndpoints() throws Exception {
        assertTrue(passes("GET", "/api/waymarktag/data"));
        assertTrue(passes("PUT", "/api/waymarktag/data"));
        assertTrue(passes("OPTIONS", "/api/waymarktag/data"));
        assertTrue(passes("GET", "/api/waymarktag/profile"));
        assertTrue(passes("OPTIONS", "/api/waymarktag/profile"));

        assertFalse(passes("GET", "/api/v1/.env"));
        assertFalse(passes("GET", "/api/waymarktag/unknown"));
        assertFalse(passes("POST", "/api/waymarktag/data"));
        assertFalse(passes("PUT", "/api/waymarktag/profile"));
        assertFalse(passes("GET", "/"));
        assertFalse(passes("GET", "/.env"));
        assertFalse(passes("GET", "/actuator/env"));
    }

    /** 被放行的请求继续走 FilterChain；被拒绝的请求返回 404 JSON 且不进入后续处理 */
    private boolean passes(String method, String uri) throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest(method, uri);
        MockHttpServletResponse response = new MockHttpServletResponse();
        boolean[] passed = {false};
        filter.doFilter(request, response, (req, res) -> passed[0] = true);
        if (passed[0]) {
            return true;
        }
        assertEquals(404, response.getStatus());
        assertEquals("application/json;charset=UTF-8", response.getContentType());
        assertTrue(response.getContentAsString().contains("\"error\":\"not_found\""));
        return false;
    }
}
