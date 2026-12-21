package com.waymarktag.sync.service;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

/**
 * 同步数据的明文结构，与扩展导出的 JSON 一致：
 * { version, theme, engine, pages: [{ id, name, items: [node...] }], notes: [{ id, title, content, updatedAt }] }
 * node 为 { id, type: "site"|"folder", name, links?: [...], items?: [...] }
 * notes 为便签（随手记录的内容，多端同步），可为空数组。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public record DataPayload(Integer version, String theme, String engine, List<Page> pages, List<Note> notes) {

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

    @JsonIgnoreProperties(ignoreUnknown = true)
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Note(String id, String title, String content, Long updatedAt) {
    }
}
