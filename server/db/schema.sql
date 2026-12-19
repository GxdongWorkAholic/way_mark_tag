-- WayMarkTag 自托管同步后端 PostgreSQL 16+ 建表脚本（纯 SQL，DBX / DataGrip / psql 均可直接执行）
--
-- 用法：在 DBX 中连接 waymarktag 数据库后，整段执行本文件即可。
-- 全部语句为 IF NOT EXISTS，可重复执行；不包含建库语句（纯 SQL 会话无法切换数据库）。
-- 新环境首次需先建库：在 DBX 中连 postgres 库执行下面这句（角色名含大写字母必须加双引号）：
--   CREATE DATABASE waymarktag OWNER "user_rDCPm3";

-- 用户：Token 只存 SHA-256 摘要（用于查找），MAC 密钥由客户端 Token 单向派生，
-- 数据库泄露不会直接暴露 Token 或加密密钥。
CREATE TABLE IF NOT EXISTS wmt_user (
    id            BIGSERIAL    PRIMARY KEY,
    username      VARCHAR(64)  NOT NULL,
    token_hash    CHAR(64)     NOT NULL,
    mac_key       CHAR(64)     NOT NULL,
    data_version  SMALLINT     NOT NULL DEFAULT 3,
    theme         VARCHAR(16)  NOT NULL DEFAULT 'light',
    engine        VARCHAR(32)  NOT NULL DEFAULT 'google',
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT uk_wmt_user_username   UNIQUE (username),
    CONSTRAINT uk_wmt_user_token_hash UNIQUE (token_hash)
);

-- 分页：对应导出 JSON 的 pages[]
CREATE TABLE IF NOT EXISTS wmt_page (
    id          BIGSERIAL    PRIMARY KEY,
    user_id     BIGINT       NOT NULL REFERENCES wmt_user (id) ON DELETE CASCADE,
    page_key    VARCHAR(64)  NOT NULL,
    name        VARCHAR(32)  NOT NULL,
    sort_order  INTEGER      NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT uk_wmt_page_user_key UNIQUE (user_id, page_key)
);

-- 节点：文件夹（folder）或网站（site），parent_id 为空表示直接挂在分页下
CREATE TABLE IF NOT EXISTS wmt_node (
    id          BIGSERIAL    PRIMARY KEY,
    user_id     BIGINT       NOT NULL REFERENCES wmt_user (id) ON DELETE CASCADE,
    page_id     BIGINT       NOT NULL REFERENCES wmt_page (id) ON DELETE CASCADE,
    parent_id   BIGINT       NULL     REFERENCES wmt_node (id) ON DELETE CASCADE,
    node_key    VARCHAR(64)  NOT NULL,
    node_type   VARCHAR(8)   NOT NULL,
    name        VARCHAR(32)  NOT NULL,
    sort_order  INTEGER      NOT NULL DEFAULT 0,
    depth       SMALLINT     NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT uk_wmt_node_user_key UNIQUE (user_id, node_key),
    CONSTRAINT ck_wmt_node_type CHECK (node_type IN ('site', 'folder'))
);

CREATE INDEX IF NOT EXISTS idx_wmt_node_page_parent ON wmt_node (page_id, parent_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_wmt_node_user_parent ON wmt_node (user_id, parent_id);

-- 链接：site 节点下的 links[]
CREATE TABLE IF NOT EXISTS wmt_link (
    id          BIGSERIAL     PRIMARY KEY,
    node_id     BIGINT        NOT NULL REFERENCES wmt_node (id) ON DELETE CASCADE,
    label       VARCHAR(32)   NOT NULL DEFAULT '',
    url         VARCHAR(2048) NOT NULL,
    sort_order  INTEGER       NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wmt_link_node ON wmt_link (node_id, sort_order);
