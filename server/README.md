# WayMarkTag 自托管同步后端

一个简单的 Spring Boot 服务，为扩展「设置 → 数据 → 自托管」提供加密同步接口。

| 组件 | 版本 |
| --- | --- |
| JDK | 21 |
| Spring Boot | 4.2.1（Spring Framework 7 / Jackson 3） |
| Maven | 3.10+ |
| 数据库 | PostgreSQL 16+ |
| 缓存 | Redis 6+（防重放 Nonce、频率限制，key 前缀 `wmt:`） |

## 目录

```
server/
├─ pom.xml
└─ src/
   ├─ main/
   │  ├─ java/com/waymarktag/sync/
   │  │  ├─ SyncServerApplication.java
   │  │  ├─ auth/
   │  │  │  ├─ AuthResult.java               鉴权结果（用户 + 本次请求派生的 encKey）
   │  │  │  ├─ SyncUser.java
   │  │  │  └─ RequestAuthenticator.java    鉴权、签名校验、防重放、限流
   │  │  ├─ config/WaymarkTagProperties.java
   │  │  ├─ crypto/CryptoService.java       密钥派生、HMAC 签名、AES-256-GCM 加解密
   │  │  ├─ repo/
   │  │  │  ├─ UserRepository.java
   │  │  │  └─ UserDataRepository.java      结构化表读取 / 事务内整体替换
   │  │  ├─ service/
   │  │  │  ├─ DataPayload.java             同步数据 JSON 结构（pages/items/links）
   │  │  │  ├─ SyncEnvelope.java            加密信封
   │  │  │  └─ SyncDataService.java         解密校验 / 组装加密
   │  │  └─ web/
   │  │     ├─ SyncController.java          GET / PUT /api/waymarktag/data
   │  │     ├─ ApiException.java
   │  │     ├─ ErrorResponse.java
   │  │     ├─ SyncResponse.java
   │  │     └─ GlobalExceptionHandler.java
   │  └─ resources/
   │     ├─ application.yml                 公共配置（默认激活 dev、端口、日志级别）
   │     ├─ application-dev.yml             dev：连 101.200.220.106 的映射端口
   │     ├─ application-prod.yml            prod：连 101.200.220.106 的宿主机映射端口
   │     └─ logback-spring.xml              日志输出、级别与按天压缩归档
   ├─ db/
   │  ├─ schema.sql                        基础建表脚本（纯 SQL，DBX / DataGrip / psql 均可直接执行）
   │  └─ migration-20261221.sql            本次变更 SQL（role / 工具箱权限表 / 便签表）
   └─ test/…                               加密算法向量测试 + 同步服务 / 容器装配测试
```

## 安全设计

加密和签名算法与前端页面一致（标准 HMAC-SHA256 / AES-256-GCM，前端用纯 JS 实现），Token 由用户填写并随请求携带：

```
tokenHash = hex(SHA-256(token))                                   服务端按它查用户
encKey    = HMAC-SHA256(key = token, msg = "waymarktag:enc:v1")   服务端按本次请求的 Token 临时派生，用于 AES-256-GCM 解密 / 加密
macKey    = HMAC-SHA256(key = token, msg = "waymarktag:mac:v1")   请求 / 响应 HMAC-SHA256 签名
```

数据库只保存 `token_hash` 和 `mac_key`，不保存 Token 明文。传输过程中同步数据是 AES-256-GCM 密文；服务端在请求内用 `encKey` 解密后**明文存入结构化表**（`wmt_page / wmt_node / wmt_link / wmt_note`，方便直接查询和运维），返回时再从结构化表组装 JSON 重新加密。即拿到数据库可以读到同步数据，但无法还原 Token。

### 请求

请求头：

| 请求头 | 说明 |
| --- | --- |
| `Authorization: Bearer <token>` | 用户 Token |
| `X-WM-Timestamp` | 当前 Unix 时间（秒），与服务端偏差超过 300 秒拒绝 |
| `X-WM-Nonce` | 每次请求随机生成的 16 字节 base64url 串 |
| `X-WM-Signature` | `hex(HMAC-SHA256(macKey, 签名串))` |

签名串（`\n` 为换行）：

```
METHOD
/api/waymarktag/data
<TIMESTAMP>
<NONCE>
hex(SHA-256(raw body))
```

GET 的 body 为空字节（`hex(SHA-256(""))`）。服务端先校验签名，再用 Redis `SET key 1 NX EX <nonce-ttl>` 记录 Nonce，重复的 Nonce 会被拒绝（防重放），之后再做每用户每分钟 120 次的计数限流。Redis 仅用于这两项，key 均以 `wmt:` 为前缀：

| key | 说明 |
| --- | --- |
| `wmt:nonce:<userId>:<nonce>` | 已使用的请求 Nonce，`SET NX EX 600`，防重放 |
| `wmt:rate:<userId>:<分钟序号>` | 每分钟请求计数，`INCR` 后设 120 秒过期，超过 120 次返回 `429` |

### 同步数据格式

- `PUT /api/waymarktag/data` 的请求体是 AES-256-GCM 加密后的信封：

```json
{ "v": 1, "alg": "AES-256-GCM", "iv": "<base64 12 字节>", "ct": "<base64 密文 + 16 字节认证标签>" }
```

  明文为导出 JSON `{ version, theme, engine, pages, notes }`，附加认证数据 `AAD = "waymarktag:sync:v1"`。服务端解密、校验后在事务内整体替换该用户的结构化数据（`wmt_page / wmt_node / wmt_link / wmt_note` 及 `wmt_user` 的 `theme / engine / data_version`），成功返回 `204`。
- `GET /api/waymarktag/data` 从结构化表组装同样的明文 JSON、重新加密后返回信封并附带响应签名：

```json
{ "v": 1, "iv": "...", "ct": "...", "ts": 1700000000, "sig": "<hex>" }
```

  `sig = HMAC-SHA256(macKey, "RESP\n/api/waymarktag/data\n<ts>\n<iv>\n<ct>")`，扩展端校验签名和时间戳后才解密。远端无数据返回 `404`。
- 认证 / 签名 / 时间戳 / 重放失败统一返回 `401`，请求体格式错误 `400`，超限 `413`，限流 `429`，响应体均为 `{ "error": "...", "message": "..." }`。
- 接口开启 CORS（`/api/**`，允许任意来源及 `Authorization` / `Content-Type` / `X-WM-*` 请求头），浏览器扩展页面可以直接跨域调用，无需在 manifest 中申请 host 权限。

> 生产部署请务必在反向代理上启用 HTTPS（Let's Encrypt / 云厂商证书等），否则 Bearer Token 会在链路上明文传输。

## 数据库表

`server/db/schema.sql` 是纯 SQL 建表脚本：在 DBX / DataGrip / psql 中连接 `waymarktag` 数据库后整段执行即可，创建 4 张基础表（全部 `IF NOT EXISTS`，可重复执行）；本次变更的 `wmt_user.role`、`wmt_toolbar_permission`、`wmt_note` 在 `server/db/migration-20261221.sql` 里，新环境与已有库都需要再执行一次该文件（可重复执行）。脚本里不含建库语句（纯 SQL 会话无法切换数据库），新环境需先在 `postgres` 库手动建库。应用启动时**不会**自动建库或建表，需手动执行（见下方部署步骤）。

| 表 | 说明 |
| --- | --- |
| `wmt_user` | 同步用户：用户名、`token_hash`、`mac_key`，以及 `data_version / theme / engine`；`migration-20261221.sql` 增加 `role`（`user` / `dev` / `admin`） |
| `wmt_page` | 分页（`pages[]`），`page_key` 为导出 JSON 里的 `id` |
| `wmt_node` | 树节点：`site` 网站或 `folder` 文件夹，`parent_id` 指向父文件夹，`node_key` 为 JSON 里的 `id` |
| `wmt_link` | 网站节点下的链接（`links[]`） |
| `wmt_note` | 便签（`notes[]`）：`note_key` 为 JSON 里的 `id`，明文内容为 `title / content / updatedAt`，随同步数据多端同步 |
| `wmt_toolbar_permission` | 角色工具栏权限：`role` + `type`（目前固定 `toolbar`）+ `permissions`（单个按钮标识，如 `resetToken` / `stickyNote`，每个按钮一条记录），默认 `user` 只有 `stickyNote` 一条，`dev` / `admin` 各有 `resetToken`、`stickyNote` 两条 |

这些表就是同步接口的唯一数据源：`json-to-sql.mjs` 手动导入的数据扩展可直接拉取；扩展上传的数据也会写回这些表。旧版本留下的 `wmt_sync_data` 表已不再使用，已有库可执行 `DROP TABLE IF EXISTS wmt_sync_data;` 清理（不删也不影响）。

## 部署与运行

默认交付形式是可执行 jar。端口一览：

| 项目 | 端口 | 说明 |
| --- | --- | --- |
| 应用服务 | **8923** | `application.yml` 的 `server.port`，扩展自托管地址填 `http://101.200.220.106:8923`（生产建议走 HTTPS 域名） |
| PostgreSQL | 5432 | `101.200.220.106:5432`（prod 容器内用容器名 `1Panel-postgresql-G4ls`） |
| Redis | 6379 | `101.200.220.106:6379`（prod 容器内用容器名 `1Panel-redis-Nekm`） |

### 1. 生产环境（复用 101.200.220.106 上已有的 1Panel 容器）

不需要另外起数据库容器，直接使用服务器上已运行的：

| 用途 | 容器名 | 镜像 | 端口 |
| --- | --- | --- | --- |
| PostgreSQL | `1Panel-postgresql-G4ls` | `postgres:18.7-alpine` | 5432 |
| Redis | `1Panel-redis-Nekm` | `redis:8.12.2` | 6379 |

首次使用前在服务器上手动创建账号、建库、建表（容器内默认超级用户是 `postgres`，按 1Panel 实际配置调整；角色名含大写字母必须加双引号）：

```bash
# 1) 创建账号（已有可跳过）
docker exec -it 1Panel-postgresql-G4ls psql -U postgres -c "CREATE USER user_rDCPm3 WITH PASSWORD '换成你的密码';"
# 2) 建库（已有可跳过）
docker exec -it 1Panel-postgresql-G4ls psql -U user_rDCPm3 -d postgres -c "CREATE DATABASE waymarktag OWNER \"user_rDCPm3\";"
# 3) 建表（连 waymarktag 库执行 schema.sql）
docker exec -i 1Panel-postgresql-G4ls psql -U user_rDCPm3 -d waymarktag < server/db/schema.sql
```

- 应用启动时不会自动建库、建表，也不会写入任何数据；库/表需按上面手动准备。
- 1Panel 的 Redis 如果设置了密码，把密码填到对应 profile 配置文件的 `spring.data.redis.password`。
- 两个容器端口已映射到 `0.0.0.0`，所以 jar 在宿主机或其它机器上通过 `101.200.220.106:5432 / 6379` 就能访问。
- 如果应用也要放进 Docker，需在启动应用容器时加入这两个容器所在的网络（用 `docker inspect 1Panel-postgresql-G4ls -f '{{json .NetworkSettings.Networks}}'` 查网络名，例如 `-p 8923:8923 --network <网络名>`），此时才可以把配置里的主机改成容器名 `1Panel-postgresql-G4ls` / `1Panel-redis-Nekm`；宿主机直接跑 jar 必须用 `101.200.220.106`。

### 2. 构建 jar

```bash
cd server
mvn -B package
# 产物：target/waymarktag-sync-server-1.0.0.jar
```

### 3. 启动（两个 profile：`dev` / `prod`）

配置全部直接写在 yml 里，不使用环境变量：

| 文件 | 是否入库 | 用途 | 数据库 / Redis 主机 |
| --- | --- | --- | --- |
| `src/main/resources/application.yml` | 是 | 公共配置（端口 8923、默认激活 `dev`、`waymarktag.*` 参数） | — |
| `src/main/resources/application-dev.yml` | **否（已 gitignore）** | dev：jar 直接运行 | `101.200.220.106:5432` / `101.200.220.106:6379` |
| `src/main/resources/application-prod.yml` | **否（已 gitignore）** | prod：jar 直接运行在宿主机（经映射端口连库 / Redis） | `101.200.220.106:5432` / `101.200.220.106:6379` |

`application-dev.yml` 和 `application-prod.yml` 含数据库 / Redis 密码，已加入 `.gitignore` 不提交到 git。新环境拉下代码后，先按下面的模板创建这两个文件（dev 和 prod 结构相同，默认都用 `101.200.220.106`；只有应用放进 Docker 并与数据库容器同网络时，才把 host 换成容器名 `1Panel-postgresql-G4ls` / `1Panel-redis-Nekm`），把账号密码改成实际值，再执行 `mvn -B package`（文件在打包时会被打进 jar）。

**模板**（以 `application-dev.yml` 为例，jar 直接运行，连 101.200.220.106 的映射端口）：

```yaml
# 开发环境（默认 profile）：jar 直接运行，连 101.200.220.106 上映射出来的 PostgreSQL / Redis 端口
spring:
  datasource:
    url: jdbc:postgresql://101.200.220.106:5432/waymarktag
    username: waymarktag
    password: 换成你的PostgreSQL密码
  data:
    redis:
      host: 101.200.220.106
      port: 6379
      password: 换成你的Redis密码
      database: 0
```

> 1Panel 里实际的数据库用户名可能不是 `waymarktag`（例如随机生成的 `user_xxx`），把 `username` / `password` 一起改成实际值即可。Redis 没设密码时 `password` 写 `""`。

**dev：jar 直接运行（默认）**

```bash
java -jar target/waymarktag-sync-server-1.0.0.jar
# 等价于 --spring.profiles.active=dev
```

**prod：jar 直接运行在宿主机（连 `101.200.220.106` 映射端口）**

```bash
java -jar target/waymarktag-sync-server-1.0.0.jar --spring.profiles.active=prod
```

上传到服务器后的启动示例（Linux / Git Bash 路径，后台运行 + 日志落盘）：

```bash
cd <your-path>
nohup java -jar waymarktag-sync-server-1.0.0.jar --spring.profiles.active=prod > /dev/null 2>&1 &
echo $! > waymarktag-sync.pid
# 停止：kill $(cat waymarktag-sync.pid)

# 或使用仓库脚本（推荐）：bash scripts/backend-ctl.sh stop / start / restart / status
```

> 日志目录由启动类在 Logger 初始化前按 jar 所在位置确定（`-Dwaymarktag.log.dir=...` 或 `-Dlogging.file.path=...` 可覆盖），**不再依赖启动时的工作目录**：用 `java -jar` 启动时固定写到 jar 同目录的 `logs/`。日志由 logback 写入文件，`nohup` 输出重定向到 `/dev/null` 即可。

注意事项：
- 需要 JDK 21；jar 需已上传到该路径且未改名（`waymarktag-sync-server-1.0.0.jar`）。
- `<your-path>/...` 是 Linux / Git Bash 写法；Windows PowerShell / cmd 中要写成 `D:\your-path\waymarktag-sync-server-1.0.0.jar` 形式。
- `application-prod.yml` 里的数据库 / Redis 主机是 `101.200.220.106`（宿主机映射端口），不要写成 `1Panel-postgresql-G4ls` / `1Panel-redis-Nekm` 这类容器名：容器名只能在同一个 Docker 网络内的容器里解析，宿主机上直接 `java -jar` 会报 UnknownHostException，所有带鉴权的请求都会返回 HTTP 500。
- 启动日志出现 `The following 1 profile is active: "prod"`、Tomcat 监听 8923 即成功。

### 日志

- 当天运行日志：`<日志目录>/waymarktag-sync.log`（同时输出到控制台），启动完成后最后一行 INFO 会打印日志文件的绝对路径。
- 历史归档：每天滚动一次，自动 gzip 压缩为 `<日志目录>/年/月/日/waymarktag-sync.log.gz`，例如 `logs/2026/12/19/waymarktag-sync.log.gz`。
- 日志目录：
  - 生产用 `java -jar ...` 启动 → **jar 同目录的 `logs/`**（与从哪个目录启动、是否 `cd` 无关）。
  - 开发时（`target/classes` 或 Maven 多 classpath）→ 工作目录的 `./logs`（建议在 `server` 目录下启动，即 `server/logs/`，已 gitignore）。
  - 可用 `-Dwaymarktag.log.dir=/path/to/logs` 或 `-Dlogging.file.path=/path/to/logs` 显式覆盖。
- 级别：`root=WARN`，`com.waymarktag.sync=INFO`。
  - INFO：启动信息、GET / PUT 同步成功（用户 id、分页数、字节数）。
  - WARN：被拒绝的请求（401/400/429 等）。
  - ERROR：未预期异常及堆栈。
  - 框架（Spring / Hikari / Tomcat 等）INFO 全部关闭，不记录 Token 和同步数据明文，日志量很小。
- 如果服务器上看不到日志，先确认已换成新 jar（旧 jar 没有 `logback-spring.xml`，只打控制台）；新 jar 即使 `> /dev/null 2>&1` 也会在 jar 同目录生成 `logs/waymarktag-sync.log`。
- 如需调整级别，改 `application.yml` 的 `logging.level.*`（如排查问题临时设为 `DEBUG`）。

### 4. 手动建库建表

`server/db/schema.sql` 是纯 SQL 建表脚本（不含 psql 专属命令），在 DBX / DataGrip 中：
1. 连接 `waymarktag` 数据库（新环境需先在 `postgres` 库执行：
   ```sql
   CREATE DATABASE waymarktag OWNER "user_rDCPm3";
   ```
   角色名含大写字母必须加双引号，否则会被折成小写报 role does not exist；库已存在则跳过这步）
2. 打开 `server/db/schema.sql` 整段执行：创建 4 张基础表及索引；再打开 `server/db/migration-20261221.sql` 整段执行：补 `role` 列、新增 `wmt_toolbar_permission` 与 `wmt_note`。两个文件都可重复执行。

命令行 psql：
```bash
psql -h 101.200.220.106 -p 5432 -U user_rDCPm3 -d postgres  -c "CREATE DATABASE waymarktag OWNER \"user_rDCPm3\";"
psql -h 101.200.220.106 -p 5432 -U user_rDCPm3 -d waymarktag -f server/db/schema.sql
psql -h 101.200.220.106 -p 5432 -U user_rDCPm3 -d waymarktag -f server/db/migration-20261221.sql
```

## 创建用户 / 设置 Token

在装有 Node 的机器上执行：

```bash
# 随机生成 Token
node scripts/make-token.mjs alice

# 使用自己记得住的值（如密码，至少 8 个字符，建议 12 位以上）
node scripts/make-token.mjs alice --token 我的密码123456
```

脚本会输出 Token 和一条 `INSERT INTO wmt_user ... ON CONFLICT (username) DO UPDATE ...` 的 SQL，在数据库里执行即可：

- 用户名不存在时创建用户；已存在时更新 `token_hash / mac_key`，**旧 Token 立即失效**（忘记 Token 时重新执行一次即可）。
- Token 填到扩展入口的「连接自托管服务」整页连接界面里，填一次后浏览器会记住，不需要每次输入；数据库里只有它的摘要。
- 不传 `--token` 时随机生成 32 字节 Token；传了 `--token` 就用你给的值，自己好记。

## 把导出的 JSON 导入为 SQL 数据

在扩展设置里「导出」得到 JSON 文件后，把 JSON 和要导入的用户 id 传给脚本：

```bash
node scripts/json-to-sql.mjs backup.json --user-id 1
```

- 默认在 JSON **同目录**生成同名 `.sql` 文件（`backup.json` → `backup.sql`），可用 `-o out.sql` 指定别的路径。
- **默认不会改已存在用户的 Token**：`wmt_user.id` 已存在时只更新 `theme / engine / data_version`，`token_hash / mac_key` 保持原样；只有该 id 不存在、需要新建用户时才写入脚本生成的 Token。Token 永不过期，导入数据不需要重新配置扩展。
- 需要主动换 Token 时加 `--rotate-token`：会同时替换该用户的 `token_hash / mac_key`，执行后旧 Token 失效，把打印出的新 Token 填到扩展即可。
- `--user-id` 是 `wmt_user.id`（默认 1，也可以用 `-u`）：该 id 已存在则保留原用户名；不存在则自动 `INSERT` 新用户（`--username` 指定用户名，默认 `waymarktag`，仅在新建用户时使用）。
- SQL 在一个事务里：`wmt_user` upsert → 删除该用户已有的 `wmt_page`（级联删除节点和链接）→ 按层级重新插入分页、节点、链接 → `COMMIT`，可重复执行。
- 节点（文件夹 / 网站）和链接顺序与导出 JSON 一致，导出 JSON 里的 `id` 保留在 `page_key` / `node_key`。
- 执行：`psql -h 101.200.220.106 -U user_rDCPm3 -d waymarktag -f backup.sql`。

不想导入数据、只创建用户时仍可用 `make-token.mjs`（同样输出永不过期的 Token 和 `INSERT INTO wmt_user` 的 SQL）。

## 测试

```bash
cd server
mvn test
```

- `CryptoServiceTest`：用 Node `crypto` 生成的固定向量校验密钥派生、请求签名、响应签名与扩展端完全一致，以及 AES-256-GCM 加解密往返。
- `SyncDataServiceTest`：校验信封 / 明文校验、结构化表组装与保存逻辑。
- `SyncContextTest`：不连真实数据库 / Redis，只验证 Spring 容器装配。
