# WayMarkTag · 新标签页前端 + 扩展壳

把 `open_design/index.html` 那个单文件原型，做成了 **可独立部署的前端页面**，界面与功能保持与原型一致；浏览器扩展只是一个很薄的壳：新标签页读取「前端页面地址 + Token」后跳转到前端页面。

- 技术栈：**Vue 3（SFC）+ Vite + 原生 CSS**，无 UI 框架、无路由、无状态库
- 交付物：`npm run package` 在 `output/release/` 下统一产出 `extension/`（扩展壳）、`frontend/`（静态前端页面）、`backend/`（自托管同步后端 jar）
- **改前端不用重发火狐**：前端页面部署在你的静态服务器（Nginx / Caddy）上，改完重新上传 `frontend/` 即可；扩展壳里只有连接页、工具栏弹窗和跳转逻辑（约 11KB），几乎不再需要更新
- **页面缓存**：前端产物带 `sw.js`（Service Worker），在 HTTPS / localhost 下自动注册，把 `index.html`、脚本和样式缓存在 Cache Storage；之后打开新标签页先命中本地缓存，同时在后台更新，网络慢时也能快速显示。扩展工具栏弹窗和前端「设置」里都有「清理缓存」按钮
- 数据：前后端同机部署，前端固定请求同源相对路径 `/api/waymarktag/data`（由 Nginx / Caddy 反向代理到后端 `127.0.0.1:8923`）；前端加密用纯 JS 实现（`@noble/hashes` + `@noble/ciphers`），HTTP / HTTPS 页面都能加解密，不依赖 `crypto.subtle`
- 没有本地模式：前端始终以自托管远端为数据源，`localStorage` / `chrome.storage.local` 只作缓存

## 为什么是 Vue 3 + Vite

可以，但**必须走构建**：MV3 扩展页的默认 CSP 是 `script-src 'self'`，禁用 `eval`/`new Function`，而 Vue 的浏览器内模板编译（`vue.global.js` 的 runtime compiler）正是用 `new Function` 实现的，会被直接拒绝执行。

所以前端用 SFC + Vite 在构建期把模板预编译成 render 函数，产物里没有任何 `eval`。扩展壳本身是原生 JS，不含 Vue 前端代码。

## 目录

```
WayMarkTag/
├─ index.html                  Vite 入口（构建后成为静态前端页面的入口，SPA）
├─ vite.config.js              按 --mode chrome|firefox|web 输出：chrome/firefox 构建扩展壳，web 构建前端页面
├─ shell/                      扩展壳（原生 JS，不含 Vue）
│  ├─ index.html               新标签页：未配置时显示整页连接表单，已配置时跳转到远端前端
│  ├─ setup.html               工具栏图标弹窗：主视图（连接状态 + 页面缓存清理），右上角齿轮打开连接设置
│  ├─ main.js                  连接表单、配置存储、跳转逻辑、弹窗与清理缓存指令
│  └─ style.css                连接页 / 弹窗样式
├─ manifests/
│  ├─ manifest.chrome.json     Chrome 版 manifest
│  └─ manifest.firefox.json    Firefox 版（多了 browser_specific_settings.gecko 和主页覆盖）
├─ public/
│  ├─ theme-boot.js            首屏主题预热（必须同步、独立文件，MV3 禁内联脚本）
│  ├─ sw.js                    前端页面缓存 Service Worker（只打进 web 产物，构建时写入缓存版本戳）
│  └─ icons/                   16/32/48/128 图标
├─ src/                        前端页面源码（web 构建）
│  ├─ main.js                  先读 Token 配置，再挂载 Vue；处理 #wm_clear_cache 清理指令并注册页面缓存
│  ├─ App.vue                  页面切换：/resetToken → ResetTokenPage、/stickyNote → StickyNotePage，未连接 → ConnectPage，否则主界面
│  ├─ styles/app.css           从原型抽取的样式 + 一屏布局/两行视窗调整
│  ├─ core/
│  │  ├─ schema.js             数据结构 + sanitize / 导入清洗（与原型一致）
│  │  ├─ store.js              响应式状态、持久化、分页/节点/移动等动作
│  │  ├─ remote.js             自托管远端同步（拉取 / 自动推送 / Token / 角色权限；纯 JS 加密）
│  │  ├─ routes.js             SPA 路由（/resetToken、/stickyNote）与跳转
│  │  ├─ cache.js              页面缓存注册、状态统计、清理（Cache Storage）
│  │  ├─ ui.js                 弹窗、菜单、Toast 的 UI 状态
│  │  ├─ menus.js              右键菜单 / 移动复制对话框 / 打开节点
│  │  ├─ browser.js            browser.* / chrome.* 适配 + 打开链接
│  │  └─ gesture.js            「拖拽后吞掉一次 click」
│  └─ components/              TopBar / ClockHero / SearchBar / Board / TileItem /
│                              SiteDialog / PromptDialog / ConfirmDialog / SettingsDialog /
│                              ConnectPage（入口连接整页）/ ResetTokenPage（/resetToken 重置页）/
│                              StickyNotePage（/stickyNote 便签页）/
│                              MoveDialog + MoveTreeNode / CtxMenu / LinkMenu / Toast
├─ scripts/
│  ├─ dev-server.mjs           本地验证服务器（带 MV3 同款 CSP + chrome.* mock）
│  ├─ functional-probe.html    功能探针（在 iframe 里驱动真实页面）
│  ├─ visual-scene.html        截图对照场景
│  ├─ extract-css.mjs          从原型重新抽取样式
│  ├─ make-icons.mjs           生成 PNG 图标（无依赖）
│  ├─ run-probe.mjs            一键跑功能探针
│  ├─ clean.mjs                清理构建产物
│  ├─ package.mjs              打包并组装交付目录
│  ├─ make-token.mjs           生成用户 Token / 重置 Token（输出 SQL）
│  └─ json-to-sql.mjs          导出 JSON → PostgreSQL 导入 SQL
├─ output/                     所有构建产物（已在 .gitignore 里）
│  ├─ dist/                    构建中间产物
│  │  ├─ chrome/               Chrome 扩展壳产物（开发时可直接加载）
│  │  ├─ firefox/              Firefox 扩展壳产物
│  │  └─ web/                  静态前端页面产物
│  └─ release/                 ★ 统一交付目录（npm run package 生成）
│     ├─ extension/            chrome/、firefox/、zip / crx / xpi / pem
│     ├─ frontend/             可直接部署的静态前端页面
│     └─ backend/              后端 jar（只放可执行 jar）
├─ server/                      自托管同步后端源码（Spring Boot 4.2 + PostgreSQL + Redis）
│  └─ db/schema.sql             PostgreSQL 基础建表脚本
│     migration-20261221.sql    本次变更 SQL（角色 / 工具箱权限 / 便签，可重复执行）
└─ open_design/                原始单文件原型（设计基准）
```

## 构建与开发

```bash
npm install

npm run build           # 一次构建全部 → output/dist/chrome/（扩展壳）+ firefox/（扩展壳）+ web/（前端）
npm run build:chrome    # 只构建 Chrome 扩展壳  → output/dist/chrome/
npm run build:firefox   # 只构建 Firefox 扩展壳 → output/dist/firefox/
npm run build:web       # 只构建静态前端       → output/dist/web/

npm run dev             # 监听改动并自动重建（Chrome 扩展壳）
npm run dev:firefox     # 同上，Firefox 扩展壳
npm run dev:web         # 同上，静态前端
```

## 打包（交付目录）

```bash
npm run release         # 推荐：先 clean 再完整打包，从头生成 output/release/
npm run clean           # 只清理 output/dist、output/release、server/target、server/logs（不动 .keys/）
npm run package         # 构建扩展 + 前端 + 后端 jar，并组装 output/release/
```

需要本机有 Node、Maven 与 JDK 21；Chrome 存在时会顺带生成 `.crx`。扩展打包私钥固定保存在 `.keys/waymarktag.pem`（已 gitignore），`npm run clean` 不会删它，所以重复完整打包扩展 ID 不变。

产出统一在 `output/release/` 一个目录下，分为三个子目录：

| 目录 / 文件 | 说明 |
| --- | --- |
| `extension/chrome/`、`extension/firefox/` | 扩展壳目录（约 11KB JS + 连接页 / 弹窗），可在浏览器开发者模式直接加载 |
| `extension/waymarktag-chrome-<版本>.zip` | Chrome 产物压缩包 |
| `extension/waymarktag-chrome-<版本>.crx` | Chrome 打包格式，由本机 Chrome 的 `--pack-extension` 生成 |
| `extension/waymarktag-firefox-<版本>.xpi` | Firefox 扩展包（XPI 就是 ZIP） |
| `extension/waymarktag.pem` | Chrome 打包私钥，主副本在仓库 `.keys/waymarktag.pem`，打包时自动复制，**不要删**，否则扩展 ID 会变 |
| `frontend/` | 静态前端页面（`index.html` + `assets/` + 页面缓存 `sw.js`），部署到 Nginx / Caddy 等静态服务器即可访问；改前端只需重新上传这个目录 |
| `backend/waymarktag-sync-server-1.0.0.jar` | 自托管同步后端可执行 jar（JDK 21），交付目录只放这一个文件；建表脚本见 `server/db/schema.sql`（本次变更见 `server/db/migration-20261221.sql`），Token / 导入脚本见 `scripts/` |

每次 `npm run package` 会清理并重建 `output/release/`（会保留扩展打包私钥）。

两点现实限制：

- **.crx 不能直接装**：现代 Chrome 只允许从商店安装，拖拽 off-store 的 CRX 会被拒绝（企业策略或 Linux 开发者模式除外）。日常还是用「加载已解压的扩展程序」；CRX 主要用于分发存档、上架素材。
- **.xpi 未签名**：正式版 Firefox 会拒绝安装未签名扩展，只有 Developer Edition / Nightly（或 `about:config` 里 `xpinstall.signatures.required=false`）能装。要正式分发得走 `web-ext sign` 或上架 AMO（需要 AMO 账号）。
- **数据声明**：`manifests/manifest.firefox.json` 里已按 AMO 要求声明 `browser_specific_settings.gecko.data_collection_permissions.required = ["none"]`（扩展不收集数据，同步数据只发往用户填写的自托管地址），`strict_min_version` 为 140（该声明只有 Firefox 140+ 认识）。
- **主页覆盖**：Firefox 版额外声明了 `chrome_settings_overrides.homepage`，安装后「设置 → 主页」里的「主页和新窗口」「新标签页」下拉都会出现本插件（Firefox 152+）。Firefox 会把主页一并指向扩展页面（可在设置里改回）；Chrome 版不声明该键，避免改动 Chrome 的主页设置。

## 交付与部署操作

交付物统一在 `output/release/`，其中**不包含**任何构建脚本、SQL 或 Token 脚本；`backend/` 只有可执行 jar。建表脚本留在 `server/db/`，Token / 导入脚本在根目录 `scripts/` 下，供维护时使用。

### 1. 本地一键清理并重新打包

```bash
npm install        # 首次
npm run release    # = npm run clean + npm run package：清理后从零构建扩展 / 前端 / 后端
```

- 需要本机有 Node、Maven、JDK 21；有 Chrome 时额外生成 `.crx`。
- `application-prod.yml` / `application-dev.yml` 含数据库、Redis 密码，不进 git，但打包时会写进 jar；换机器打包前要先按 `server/README.md` 的模板创建这两个文件。
- 扩展打包私钥在 `.keys/waymarktag.pem`，`npm run clean` 不会删它，重复打包扩展 ID 不变。

打包后：

```
output/release/
├─ extension/                 Chrome / Firefox 扩展与 zip / crx / xpi
├─ frontend/                  静态前端页面
└─ backend/
   └─ waymarktag-sync-server-1.0.0.jar
```

### 2. 部署后端

1. 把 `output/release/backend/waymarktag-sync-server-1.0.0.jar` 上传到服务器（例如原来 jar 所在的目录）。
2. 新环境先执行 `server/db/schema.sql`，再执行 `server/db/migration-20261221.sql`；已有库升级本次变更只需执行 `server/db/migration-20261221.sql`（可重复执行）。
3. 重启服务（日志固定写到 jar 同目录的 `logs/`，从任意工作目录启动都一样）：

   ```bash
   cd <jar所在目录>
   kill $(cat waymarktag-sync.pid) 2>/dev/null
   nohup java -jar waymarktag-sync-server-1.0.0.jar --spring.profiles.active=prod > /dev/null 2>&1 &
   echo $! > waymarktag-sync.pid
   ```

   也可以用仓库里的启停脚本（会自动查找并停止该 jar 的进程，15 秒未退出会强制 kill）：

   ```bash
   bash scripts/backend-ctl.sh status   # 查看运行状态
   bash scripts/backend-ctl.sh stop     # 停止服务
   bash scripts/backend-ctl.sh start    # 启动服务
   bash scripts/backend-ctl.sh restart  # 停止后再启动
   ```

   默认操作的 jar 是 `/gxdong-file/web/way_mark_tag/server/waymarktag-sync-server-1.0.0.jar`，可用环境变量 `SERVER_DIR` / `JAR_NAME` / `PROFILE` 覆盖，或把 jar 路径作为第二个参数传入。

4. 查看日志：`tail -f <jar所在目录>/logs/waymarktag-sync.log`。启动日志最后一行会打印日志文件的绝对路径。日志只保留关键信息：`root=WARN`（框架噪声全部屏蔽），业务 `com.waymarktag.sync=INFO` 只记录启动、GET/PUT 成功、401/400/429 拒绝（WARN）和 500 异常堆栈。
5. 服务地址：`http://101.200.220.106:8923`（`prod` 配置里已用 IP 连接 PostgreSQL / Redis）。

### 3. 创建 / 重置 Token

**方式 A：前端 Vue 页面（推荐，部署好前端后直接用）**

打开 `https://<你的域名>/resetToken`（或当前 IP 地址 `http://101.200.220.106/resetToken`）。这是前端 SPA 里的 Vue 页面 `ResetTokenPage`，静态服务器（Nginx / Caddy）已配置 SPA 回落（找不到文件时返回 `index.html`），也可以访问 `https://<你的域名>/#/resetToken`：

1. 输入用户 ID（`wmt_user.username`，当前是 `waymarktag`）
2. 选择用户角色（`wmt_user.role`）：`user` 普通用户 / `dev` 开发者 / `admin` 管理员
3. 点「重新生成 Token」，得到一串 32 位大小写字母 + 数字的新 Token，点「复制 Token」保存好
4. 点「复制 SQL」，把 SQL 在 `waymarktag` 数据库里执行（同名用户存在时旧 Token 立即失效，并同步更新角色）
5. 把 Token 填到扩展工具栏图标弹窗（或前端连接页）

页面完全在浏览器本地计算，不请求后端；SQL 里只有 `token_hash` 和 `mac_key` 两个摘要，不含 Token 明文。

用户角色决定工具箱托盘里显示哪些按钮：「便签」所有角色默认都有，`dev`、`admin` 额外显示「重置 Token」按钮。具体配置存在 `wmt_toolbar_permission` 表（`type = 'toolbar'`，每个按钮一条记录，`permissions` 为单个按钮标识，如 `resetToken` 或 `stickyNote`；`dev` / `admin` 各有两条记录），可由管理员直接增删记录控制每个角色的按钮。

**方式 B：命令行（需要 Node）**

在仓库根目录执行：

```bash
# 随机生成 Token
node scripts/make-token.mjs waymarktag

# 用自己记得住的密码作为 Token（至少 8 个字符，建议 12 位以上）
node scripts/make-token.mjs waymarktag --token 你的密码123456
```

不传 `--token` 时随机生成 32 位大小写字母 + 数字 Token；传入 `--token` 用你指定的值（至少 8 位）。脚本会输出一条 `INSERT ... ON CONFLICT (username) DO UPDATE ...` 的 SQL，在 `waymarktag` 数据库里执行即可：

- 用户名已存在时更新 `token_hash / mac_key`，**旧 Token 立即失效**；忘记 Token 时重新执行一次即可。
- Token 只需在首次连接时填一次，浏览器会记住；数据库里只存摘要。

### 4. 部署前端页面（Nginx 或 Caddy，和前后端同机）

把 `output/release/frontend/` 里的全部文件上传到服务器的一个静态目录，下面示例统一用 `/srv/waymarktag/frontend` 和域名 `waymarktag.example.com`，**请替换成自己的实际目录和域名**。

前端不需要配置后端地址：始终请求当前站点的相对路径 `/api/waymarktag/data`，由 Nginx / Caddy 原样转发到 `127.0.0.1:8923`；`/resetToken`、`/stickyNote` 等 SPA 路由在找不到文件时回落到 `index.html`。

#### 方式 A：Caddy（自动 HTTPS）

在 Caddyfile 中新增站点块（可与现有站点并列）：

```caddyfile
waymarktag.example.com {
    encode gzip

    # /api 原样转给后端：Caddy 不改写路径，/api/waymarktag/data 原样到后端 8923
    handle /api/* {
        reverse_proxy 127.0.0.1:8923
    }

    # 其余请求走前端静态文件；找不到文件回落 index.html（适配 /resetToken、/stickyNote 等 SPA 路由）
    handle {
        root * /srv/waymarktag/frontend

        @assets path /assets/*
        header @assets Cache-Control "public, max-age=604800"

        try_files {path} /index.html
        file_server
    }
}
```

步骤：

1. 域名添加 DNS A 记录指向服务器 IP；服务器放行 80 / 443 端口（Caddy 会自动申请 HTTPS 证书）。
2. 上传前端：把 `output/release/frontend/` 里的全部内容放到 `/srv/waymarktag/frontend/`，确保 Caddy 运行用户有读取权限。
3. 校验并重载：
   ```bash
   caddy validate --config /etc/caddy/Caddyfile
   systemctl reload caddy
   ```
4. 验证：
   ```bash
   curl -i https://waymarktag.example.com/api/waymarktag/data
   ```
   期望返回 `401`（`缺少 Authorization: Bearer <token>`），说明 Caddy → 后端 8923 链路正常；返回 200 HTML 或 502 则是 `/api/*` 未生效或后端未启动。再打开 `https://waymarktag.example.com/resetToken` 应显示重置 Token 页。

注意：

- `/api/*` 的 `handle` 要和前端静态文件写在**同一个站点块**里，并放在兜底的 `handle { ... }` 之前，否则 `/api/...` 会被 `try_files` 回落成 `index.html`。
- `/api/*` 只是匹配条件，`reverse_proxy 127.0.0.1:8923` 后面没有路径部分，Caddy 会原样保留请求路径，不会变成 `/api/api/...`。
- 多个站点块各自写 `/api/*` 互不冲突（Caddy 按请求域名（Host）选择站点块）。
- 如果 Caddy 跑在 Docker 容器里，`127.0.0.1:8923` 指的是容器自身，需改成宿主机可达地址（如 `172.17.0.1:8923` 或 `host.docker.internal:8923`）。

#### 方式 B：Nginx

Nginx 配置示例：

```nginx
server {
    listen 80;
    server_name waymarktag.example.com;   # 替换成自己的域名或 IP

    root /srv/waymarktag/frontend;
    index index.html;

    # 前端固定请求相对路径 /api/waymarktag/data，由 Nginx 转发到本机后端（proxy_pass 后不要加路径/斜杠）
    location /api/ {
        proxy_pass http://127.0.0.1:8923;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

#### 共同说明

- 仓库提供 `scripts/deploy-frontend.sh` 用于在服务器上更新前端：清空 `lastest/` 并把最新的 `*.zip` 解压进去（自动去掉 zip 外层目录、先解压到临时目录再替换，失败不会清空线上文件）：
  ```bash
  bash scripts/deploy-frontend.sh <www目录> [zip文件]
  # 不传 zip 文件时取 <www目录> 下修改时间最新的 *.zip
  ```
- **以后改前端**：重新 `npm run package`，只把新的 `output/release/frontend/` 覆盖上传到静态目录即可，不需要重新发火狐，也不需要重启后端。
- 前端加解密已改为纯 JS（`@noble/hashes` + `@noble/ciphers`），HTTP / HTTPS 页面下都能正常同步，不依赖 HTTPS。
- 页面缓存（`sw.js`）只在 HTTPS / localhost 下启用，所以建议用域名 + HTTPS 部署前端；`sw.js` 不要设置长缓存（用默认的协商缓存即可），否则前端更新后 SW 检查不到新版本。
- 直接在浏览器打开前端页面时，若还没 Token 会显示整页连接页，只需填 Token（接口固定同源 `/api`）。

### 5. 安装扩展并使用

- **Chrome / Edge**：`chrome://extensions` → 开发者模式 →「加载已解压的扩展程序」→ 选 `output/release/extension/chrome`。
- **Firefox**：`about:debugging#/runtime/this-firefox` →「临时载入附加组件」→ 选 `output/release/extension/firefox/manifest.json`；长期安装需把 `.xpi` 提交 AMO 签名。
- 首次新开标签页会显示整页的「连接 WayMarkTag」表单：
  - **前端页面地址**：填静态服务器上部署的前端地址，例如 `https://<你的域名>` 或 `http://101.200.220.106/`（只填到域名/根路径，不用带 `/api`）
  - **用户 Token**：填上一步设置的 Token
  - 点「保存并进入」后扩展把配置存在本机，并跳转到该前端页面；Token 通过 URL `#wm_token=...` 交给前端，前端保存后立刻清掉地址栏 hash
- 之后每次新开标签页都会直接打开你部署的前端页面；前端更新不需要更新扩展。
- **页面缓存**：前端首次打开后会注册 `sw.js`（Service Worker，仅 HTTPS 或 localhost 生效），把 `index.html`、`index.js`、`index.css`、`theme-boot.js` 缓存在浏览器本地；之后新标签页先命中缓存立即渲染，同时在后台拉新版本更新缓存（`/api/*` 同步接口不缓存）。前端重新部署后构建戳变化，新的 SW 会自动清掉旧缓存。
- 点击浏览器工具栏的 **WayMarkTag 图标**（`setup.html` 弹窗）：
  - 主视图显示当前连接的前端地址、页面缓存是否启用，以及 **清理缓存** 按钮（通过后台标签页打开 `{前端地址}#wm_clear_cache=...`，让前端清理完 Cache Storage 后自动关闭；不会影响书签和同步数据）
  - 右上角 **齿轮图标** 打开连接设置，修改前端页面地址或 Token 后保存即可；也可以在那里清除配置
- 前端页面里也可以清理缓存：主界面右上角「设置」→「页面缓存」会显示已缓存的文件数与大小，并可点「清理缓存」。
- 前端页面若 Token 失效（401）也会显示整页连接页提示。

## 加载到浏览器

**Chrome / Edge**

1. `chrome://extensions`（Edge 是 `edge://extensions`）
2. 打开右上角「开发者模式」
3. 「加载已解压的扩展程序」→ 选择 `output/release/extension/chrome` 目录（开发构建可用 `output/dist/chrome`）
4. 新开标签页会显示连接页（首次）或直接打开你部署的前端页面

**Firefox**

1. `about:debugging#/runtime/this-firefox`
2. 「临时载入附加组件」→ 选择 `output/release/extension/firefox/manifest.json`（开发构建可用 `output/dist/firefox/manifest.json`）
3. 新开标签页生效（首次显示连接页，配置后打开远端前端）；Firefox 152+ 的「设置 → 主页」里的「主页和新窗口」「新标签页」下拉也会出现 WayMarkTag

> 开发时保持 `npm run dev` 运行，改完代码在扩展管理页点一次「重新加载」（Firefox 在 about:debugging 点「重新载入」）即可。
> Firefox 的临时附加组件在浏览器重启后会消失，重新载入一次即可；正式长期使用需打包签名。

### Firefox 主页下拉里看不到本插件

- 「新标签页」下拉由 `chrome_url_overrides.newtab` 驱动，「主页和新窗口」下拉由 `chrome_settings_overrides.homepage` 驱动，两个键在 Firefox 里是分开的；本扩展两个都已声明（见 `manifests/manifest.firefox.json`）。
- 如果仍看不到：Firefox 152 之前的版本在启用新版设置页时存在 Mozilla bug（[Bug 2026324](https://bugzilla.mozilla.org/show_bug.cgi?id=2026324)），下拉不会列出扩展，但扩展本身仍在接管新标签页；升级 Firefox 即可。

## 数据

- 前端数据缓存：浏览器 `localStorage` 的 `waymarktag-start.v1`（普通网页）；若在扩展环境里打开则用 `chrome.storage.local`
- 页面缓存：前端同源 Service Worker（`sw.js`）把页面静态资源存进 Cache Storage（缓存名前缀 `waymarktag-page-`，名字带构建戳）；清理页面缓存只删这些静态资源，不动 `localStorage` 里的书签和 Token，也不动远端同步数据
- 主题预热：`theme-boot.js` 在首屏渲染前同步读取 `localStorage` 里的主题，避免闪白
- 没有本地模式：前端始终以自托管远端为数据源；本地存储只保存 Token 配置和最近一次同步的缓存
- 导出 / 导入备份已移除，设置中不再有自托管配置项
- 页面文字默认不可选中（`user-select: none`），只有输入框/文本域例外——那是编辑必需

### 自托管同步

前端没有本地模式，默认就是自托管。Token 来源有两种：

- 通过扩展新标签页打开：扩展把 Token 放在 URL `#wm_token=...` 传给前端
- 直接在浏览器打开前端页面：未配置时显示整页连接页，只需要填 **用户 Token**

Token 由服务端 `scripts/make-token.mjs` 生成；可以用 `--token 你的密码` 指定一个自己记得住的值（至少 8 位）。填一次后浏览器会记住，不需要每次输入；忘记时用同一用户名重新生成并执行 SQL 即可，旧 Token 立即失效。

连接流程：

- 先 `GET` 同源 `/api/waymarktag/data`（由 Nginx / Caddy 转发到后端 `127.0.0.1:8923`）：有数据则直接用远端数据覆盖本地；远端为空（404）则把当前数据上传
- 之后本地每次保存（增删改网站/文件夹/分页、换主题、换引擎等）都会自动 `PUT` 到远端；前端启动时也会拉取一次远端数据
- Token 配置存在前端 `localStorage` 的 `waymarktag-remote.v1`；Token 失效（401/403）时切到整页连接页，同步失败时顶栏出现重连按钮
- 扩展壳只保存「前端页面地址 + Token」在 `chrome.storage.local` 的 `waymarktag-shell.v1`，不申请任何 host 权限（只保留 `storage`），也没有后台脚本；页面缓存由前端同源 Service Worker 实现，扩展弹窗只通过后台标签页下清理指令
- 页面缓存要求前端页面是安全上下文（HTTPS 或 `localhost` / `127.0.0.1`）；用 `http://IP` 打开时浏览器不允许注册 Service Worker，弹窗里会标记「需 HTTPS」并禁用清理按钮，页面仍可正常使用

远端服务需要实现的接口（签名与加密协议 v1）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/waymarktag/profile`（同源） | 同样的认证与签名请求头（签名串里的 PATH 为 `/api/waymarktag/profile`）。200 返回 `{ username, role, permissions: ["resetToken", "stickyNote"] }`，`permissions` 来自 `wmt_toolbar_permission` 表中该角色 `type='toolbar'` 的记录 |
| `GET` | `/api/waymarktag/data`（同源） | 带 Bearer Token 与 HMAC 签名请求头。200 返回 `{ v, iv, ct, ts, sig }`（加密信封 + 响应签名），404 表示该用户还没有数据；401/403 表示 Token 无效或签名错误 |
| `PUT` | `/api/waymarktag/data`（同源） | 同样的认证和签名请求头，请求体为 AES-256-GCM 加密后的信封 `{ v: 1, alg, iv, ct }`，200/204 表示保存成功 |

- 密钥全部由 Token 在前端派生：`encKey = HMAC-SHA256(token, "waymarktag:enc:v1")` 用于 AES-256-GCM 加解密，`macKey = HMAC-SHA256(token, "waymarktag:mac:v1")` 用于签名；服务端只存 `SHA-256(token)` 摘要和 `macKey`，看不到明文数据。
- 请求头：`Authorization: Bearer <token>`、`X-WM-Timestamp`（Unix 秒）、`X-WM-Nonce`（每次随机）、`X-WM-Signature`；签名串为 `METHOD\n/api/waymarktag/data\n<TIMESTAMP>\n<NONCE>\nhex(SHA-256(body))`，GET 的 body 为空字节。
- 响应 `sig = HMAC-SHA256(macKey, "RESP\n/api/waymarktag/data\n<ts>\n<iv>\n<ct>")`，客户端校验签名和时间戳后才解密。
- 前端固定请求同源相对路径 `/api/waymarktag/data`，由 Nginx / Caddy 原样转发到 `http://127.0.0.1:8923`（前后端同机部署即可）。

仓库自带 `server/` 下的 Spring Boot 4.2.1（JDK 21）实现，使用 PostgreSQL 16+ 与 Redis，部署方法、表结构和 JSON→SQL 导入脚本见 [server/README.md](server/README.md)。

## 和原型的差异

界面（HTML 结构、class、CSS）与交互逻辑逐项对齐，只有下面这些因为「变成扩展」而必须/顺带变化的点：

| 项 | 原型 | 扩展 |
| --- | --- | --- |
| 脚本 | 单个 `<script>` 内联 | 必须在外部文件（MV3 CSP） |
| 模板 | 手写 DOM | Vue SFC，构建期编译 |
| 存储 | `localStorage` | `chrome.storage.local`（localStorage 仅作主题预热镜像） |
| 打开链接 | `<a target="_blank">` | `chrome.tabs.create()`，**不再受弹窗拦截** |
| 新增/编辑后的焦点 | 聚焦到 `li`（实际无效） | 聚焦到图块按钮（键盘可达） |
| 图标 | 名称首字母色块 | 保持不变（favicon 抓取未做） |
| 主界面布局 | 内容多时整页变高，靠页面滚动 | 整页固定一屏；常用网站视窗固定两行，滚轮/滑动每次前进一行 |

其余（时钟、问候语、搜索、分页、文件夹、多链接、右键/长按菜单、拖拽排序、移动/复制树、分页管理、黑白主题、快捷键与无障碍属性）保持一致；导出/导入备份已移除。主界面的一屏/两行视窗是在原型之后新增的布局调整，样式与交互只在前端页面里维护。

## 验证

构建产物做过三类验证，脚本都在仓库里可复跑（其中布局/截图像素对比的基线早于「一屏两行」布局调整）：

1. **布局逐项对比**：同一视口下分别量 `.topbar / .greeting / .clock / .search / .board / .tile`，原型与 Vue 版**完全相同**（top 18 / 137 / 171.8 / 323.5 / 427.5 / 499.5，宽高一致）。
2. **截图像素对比**：浅色主页、浅色设置抽屉、深色主页、深色设置抽屉、新增网站弹窗，两版逐像素 diff 结果为 0 差异或仅剩时钟秒数（≤128 灰度、几十个像素）。
3. **功能探针**：`npm run build && node scripts/run-probe.mjs --both`   - 普通模式 40 项：分页切换、进入/返回文件夹、右键菜单与 Escape、多链接菜单、新增网站（含校验、URL 规范化、焦点）、主题切换并持久化、移动对话框、拖拽排序、设置面板
   - 扩展模式 43 项：同上 + 清空 `localStorage` 后重载仍从 `chrome.storage.local` 恢复数据与主题
   - 扩展模式同时验证了在 `script-src 'self'` 的 CSP 下页面能正常渲染

功能探针针对 web 前端产物（`output/dist/web`）运行；`scripts/dev-server.mjs 4174 web` 会托管前端并给页面加上 CSP，同时提供 `/api/waymarktag/data` 假接口、`/__ext.html`（注入 `chrome.*` mock）、`/__test.html`（功能探针）、`/__scene.html`（截图场景）、`/original.html`（原型对照）。`npm run serve` 等价于 `node scripts/dev-server.mjs`（默认 chrome 扩展壳产物）。

## 常见问题

**新标签页右下角还有 Chrome 自带的「自定义 Chrome」按钮，或者还是 Chrome 默认的搜索框 + 快捷方式**

说明那个标签页没被扩展接管。扩展只替换「新标签页（Ctrl+T / 加号）」，而且同一时间只能有一个扩展覆盖新标签页。依次检查：

1. `chrome://extensions` 里扩展是否处于「已启用」；
2. 有没有另一个扩展也在覆盖新标签页（冲突时只有一个生效）；
3. 是不是直接打开了 `output/dist/chrome/index.html`——那是普通网页，不是扩展的新标签页。

「自定义 Chrome」按钮属于浏览器自身的 UI，网页和扩展都隐藏不了；正常情况下扩展接管后它就不会出现。

## 已知限制

- 图标仍是名称首字母色块，未支持真实 favicon（后续可用 `chrome-extension://<id>/_favicon/?pageUrl=…`，需 `favicon` 权限）
- 数据默认自托管同步：前端通过 Nginx / Caddy 同源 `/api` 访问后端 `127.0.0.1:8923`，需要按上面部署后端与反向代理
- 扩展壳只负责打开远端前端页面，前端页面地址填错或静态服务器未部署时新标签页会打不开页面，可点工具栏图标修改
- 未做打包签名，Firefox 正式安装需要 `web-ext sign` 或上架 AMO
- Firefox 版声明了主页覆盖，安装时 Firefox 会把主页指向扩展页面（可在「设置 → 主页」改回）
