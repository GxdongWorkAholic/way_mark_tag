-- WayMarkTag 本次变更 SQL（在已执行过 schema.sql 的库上执行，可重复执行）
--
-- 变更内容：
--   1) wmt_user 增加 role 角色列：user 普通用户 / dev 开发者 / admin 管理员
--   2) 新增 wmt_toolbar_permission：按角色控制工具箱里展示哪些按钮
--   3) 新增 wmt_note：便签（随手记的内容，随同步数据多端同步）

-- 1) 用户角色 ----------------------------------------------------------------

ALTER TABLE wmt_user ADD COLUMN IF NOT EXISTS role VARCHAR(16) NOT NULL DEFAULT 'user';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'ck_wmt_user_role'
           AND conrelid = 'wmt_user'::regclass
    ) THEN
        ALTER TABLE wmt_user
            ADD CONSTRAINT ck_wmt_user_role CHECK (role IN ('user', 'dev', 'admin'));
    END IF;
END $$;

COMMENT ON COLUMN wmt_user.role IS '用户角色：user 普通用户 / dev 开发者 / admin 管理员（dev、admin 在工具箱中额外显示重置 Token 按钮）';

-- 2) 角色工具栏权限 ----------------------------------------------------------

-- 一个按钮一条记录：role + type + permissions（如 dev / toolbar / resetToken）。
-- 同一角色有多个按钮就是多条记录；type 目前固定为 toolbar（工具箱托盘）。
CREATE TABLE IF NOT EXISTS wmt_toolbar_permission (
    id          BIGSERIAL    PRIMARY KEY,
    role        VARCHAR(16)  NOT NULL,
    type        VARCHAR(32)  NOT NULL DEFAULT 'toolbar',
    permissions VARCHAR(512) NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT uk_wmt_toolbar_permission_role_type_permission UNIQUE (role, type, permissions),
    CONSTRAINT ck_wmt_toolbar_permission_role CHECK (role IN ('user', 'dev', 'admin'))
);

-- 兼容之前建过旧版表的情况：旧版同一角色只有一条记录（多个按钮用反斜杠拼在一起）
ALTER TABLE wmt_toolbar_permission DROP CONSTRAINT IF EXISTS uk_wmt_toolbar_permission_role_type;
DELETE FROM wmt_toolbar_permission WHERE strpos(permissions, chr(92)) > 0;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'uk_wmt_toolbar_permission_role_type_permission'
           AND conrelid = 'wmt_toolbar_permission'::regclass
    ) THEN
        ALTER TABLE wmt_toolbar_permission
            ADD CONSTRAINT uk_wmt_toolbar_permission_role_type_permission UNIQUE (role, type, permissions);
    END IF;
END $$;

COMMENT ON TABLE  wmt_toolbar_permission IS '角色工具栏权限：每个按钮一条记录，控制不同角色在工具箱托盘里展示哪些按钮';
COMMENT ON COLUMN wmt_toolbar_permission.id IS '主键';
COMMENT ON COLUMN wmt_toolbar_permission.role IS '角色：user 普通用户 / dev 开发者 / admin 管理员';
COMMENT ON COLUMN wmt_toolbar_permission.type IS '权限类型（展示区域），目前固定为 toolbar（工具箱托盘）';
COMMENT ON COLUMN wmt_toolbar_permission.permissions IS '权限标识（单个按钮），例如 resetToken 或 stickyNote；同一角色多个按钮用多条记录表示';
COMMENT ON COLUMN wmt_toolbar_permission.created_at IS '创建时间';
COMMENT ON COLUMN wmt_toolbar_permission.updated_at IS '更新时间';

-- 默认权限：普通用户只有便签；dev / admin 额外有重置 Token（每个按钮一条记录）
INSERT INTO wmt_toolbar_permission (role, type, permissions) VALUES
    ('user',  'toolbar', 'stickyNote'),
    ('dev',   'toolbar', 'resetToken'),
    ('dev',   'toolbar', 'stickyNote'),
    ('admin', 'toolbar', 'resetToken'),
    ('admin', 'toolbar', 'stickyNote')
ON CONFLICT (role, type, permissions) DO NOTHING;

-- 3) 便签 --------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS wmt_note (
    id          BIGSERIAL    PRIMARY KEY,
    user_id     BIGINT       NOT NULL REFERENCES wmt_user (id) ON DELETE CASCADE,
    note_key    VARCHAR(64)  NOT NULL,
    title       VARCHAR(128) NOT NULL DEFAULT '',
    content     TEXT         NOT NULL DEFAULT '',
    sort_order  INTEGER      NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT uk_wmt_note_user_key UNIQUE (user_id, note_key)
);

CREATE INDEX IF NOT EXISTS idx_wmt_note_user_sort ON wmt_note (user_id, sort_order);

COMMENT ON TABLE  wmt_note IS '便签：随手记录的内容，随同步数据一起加密传输，多端同步';
COMMENT ON COLUMN wmt_note.id IS '主键';
COMMENT ON COLUMN wmt_note.user_id IS '所属用户（wmt_user.id）';
COMMENT ON COLUMN wmt_note.note_key IS '便签在前端的唯一标识（对应 notes[].id）';
COMMENT ON COLUMN wmt_note.title IS '便签标题（可为空）';
COMMENT ON COLUMN wmt_note.content IS '便签正文';
COMMENT ON COLUMN wmt_note.sort_order IS '便签列表排序（升序）';
COMMENT ON COLUMN wmt_note.created_at IS '创建时间';
COMMENT ON COLUMN wmt_note.updated_at IS '最近一次编辑时间';
