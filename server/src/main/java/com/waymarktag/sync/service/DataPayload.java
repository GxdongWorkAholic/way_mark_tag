package com.waymarktag.sync.service;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

/**
 * 同步数据的明文结构，与扩展导出的 JSON 一致：
 * { version, theme, engine, pages: [{ id, name, items: [node...] }] }
 * node 为 { id, type: "site"|"folder", name, links?: [...], items?: [...] }
 */
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public record DataPayload(Integer version, String theme, String engine, List<Page> pages) {

    @JsonIgnoreProperties(ignoreUnknown = true)
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Page(String id, String name, List<Node> items) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Node(String id, String type, String name, List<Node> items, List<Link> links) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Link(String label, String url) {
    }
}
