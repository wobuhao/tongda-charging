# 通达集团光伏充电桩智能改造与计费系统

面向通达集团厂区现有 3 台荣威安悦 `7kW` 单相交流充电桩（`RW-W7-C-0 / RW-W7-N-0`）的低成本无损智能化改造与光伏分时计费系统。

- **方案 A（主推基线）**：保留原 `HT 6W` 配电箱与正泰 `C40` 漏保 + `36mm RS485` 智能计量断路器（3 装机 + 1 冷备）+ 有人 `USR-DR512` 4G 网关集中入云 + 微信小程序一体端（员工充电主包 + 管理员分包）。
- **方案 B（零返工扩展预留）**：支持 `Direct4gJsonDriver` 单桩 4G 直连 MQTT JSON + 独立 PC Web 运营管理后台（`apps/admin-web`）。

---

## 目录结构

```text
E:\通达充电桩计费项目\
├── docs/                               # 对外方案报价书、实施计划书、架构统筹蓝图
├── assets/                             # 01/02/03 指引牌设计稿、员工操作引导长图与 30s 短视频
└── code/                               # 本全栈 Monorepo 工程目录
    ├── package.json                    # npm workspaces 统一脚本（typecheck / test / build）
    ├── .env.example                    # 环境变量模板（严禁将真实密钥提交至 Git）
    ├── packages/
    │   └── shared/                     # @tdcharge/shared：枚举、常量、IBreakerDriver、DTO、REST 路径契约
    ├── apps/
    │   ├── server/                     # @tdcharge/server：Fastify API + 计费/守护/状态机 + 双模驱动 + Drizzle MySQL
    │   │   ├── config/modbus-register-map.json  # 可热调的 36mm 断路器 Modbus 寄存器点表
    │   │   ├── drizzle/0001_init.sql   # MySQL 8.0/8.4 9 张核心表初始化建表 SQL
    │   │   ├── drizzle/0002_demo_seed.sql # 本地演示与初始管理员/白名单/订单种子 SQL
    │   │   └── src/
    │   ├── miniprogram/                # @tdcharge/miniprogram：uni-app (Vue 3) 微信小程序（员工主包 + 管理员分包）
    │   └── admin-web/                  # @tdcharge/admin-web：Vue 3 + Element Plus PC Web 运营管理后台
    ├── tools/
    │   └── mqtt-simulator/             # @tdcharge/simulator：USR-DR512 多从站 & 4G 直连本地 MQTT 模拟器
    ├── deploy/                         # Docker Compose（dev/prod）、MySQL 2C2G 调优、EMQX ACL、Nginx 与备份脚本
    └── scripts/                        # Windows 本地演示服务一键启停脚本
```

---

## 环境要求

| 用途 | 依赖要求 |
| :--- | :--- |
| **本地研发与演示（零外部依赖）** | Node.js `>= 22.x LTS`、npm `>= 10.x`（默认内存模式 + Mock 支付，无需 MySQL / EMQX） |
| **本地容器联调 / 2C2G 生产部署** | Docker Engine + Docker Compose v2、MySQL 8.0、EMQX 5.8、Nginx 1.26 |
| **微信小程序端预览与发布** | 微信开发者工具（导入 `apps/miniprogram/dist/.../mp-weixin`） |

---

## 一、本地快速启动（零依赖演示模式）

### 1. 安装依赖与首次编译

> **注意**：`apps/server` 在原生 Node 22 运行编译后的 `dist/index.js` 时会读取 `@tdcharge/shared/dist/index.js`，首次启动前必须先完成一次编译。

```bash
cd E:\通达充电桩计费项目\code

# 1. 安装全部 workspace 依赖
npm install

# 2. 编译共享契约包、后端服务、PC 后台与模拟器
npm run build -w @tdcharge/shared
npm run build
```

### 2. 启动方式 A：前台终端启动（推荐开发调试）

打开两个终端窗口，分别启动后端服务和 PC 管理后台：

```bash
# 终端 1：启动后端服务（默认内存演示模式 + Mock 微信支付，监听 127.0.0.1:3000）
cd E:\通达充电桩计费项目\code\apps\server
node dist/index.js
```

```bash
# 终端 2：启动 PC 管理后台（Vite 开发服务，监听 0.0.0.0:5174，支持本机及局域网访问，自动代理 /api/v1 -> :3000）
cd E:\通达充电桩计费项目\code
npm run dev -w @tdcharge/admin-web
```

### 3. 启动方式 B：Windows 后台常驻一键启停

本仓库已在 Windows 下配置了按需手动触发的后台服务脚本（不开机自启，不占用终端窗口）：

- **一键启动**：运行 `scripts\start-demo.cmd`
- **一键停止**：运行 `scripts\stop-demo.cmd`
- **一键切换本机 MySQL 持久化**：双击运行 `scripts\init-local-mysql.cmd`（输入本机 MySQL `root` 密码，自动完成建库、导入 `0001_init.sql` + `0002_demo_seed.sql`、生成 `.env` 并重启后端）
- **运行日志**：位于 `logs\server.out.log` / `logs\server.err.log` / `logs\admin-web.out.log`

### 4. 本地演示访问与默认账号

启动完成后打开浏览器访问：

- **PC 管理后台（本机）**：`http://127.0.0.1:5174/`
- **PC 管理后台（局域网）**：`http://<本机局域网IP>:5174/`（默认监听 `0.0.0.0:5174`）
- **后端健康检查**：`http://127.0.0.1:3000/api/health`（返回 `{"status":"ok",...}`）

| 演示角色 | 工号 | 姓名 | 默认密码 | 可访问模块 |
| :--- | :--- | :--- | :--- | :--- |
| **管理员（ADMIN）** | `TD999` | `李主管` | `tdcharge-admin` | 设备大盘与应急拉合闸、白名单管理、光伏调价、月结报表、异常单核销 |
| **财务（FINANCE）** | `TD888` | `王财务` | `tdcharge-admin` | 财务月结报表查看与 `.xlsx` / `.csv` 导出 |

> 内存演示模式会自动预置：3 装机桩 + 1 冷备桩（其中 `TD-AC02` 模拟 `6.61 kW` 实时充电，表底每 15 秒自动递增）、5 名员工白名单、默认 `10:00–16:00` 光伏 `¥0.50/度` & `16:00–10:00` 市电 `¥0.90/度` 规则、2 笔 `2026-11` 已结算订单（含分段退差），以及 1 笔断网挂起异常单 `TD20261130ABNORM01`。

---

## 二、微信小程序端编译与预览（`apps/miniprogram`）

1. 如需对接自有联调/生产后端，先修改 `apps/miniprogram/src/api/client.ts` 中的 `API_BASE_URL`。
2. 执行微信小程序编译：

```bash
cd E:\通达充电桩计费项目\code

# 开发态热编译（输出到 apps/miniprogram/dist/dev/mp-weixin）
npm run dev:mp-weixin -w @tdcharge/miniprogram

# 或生产包编译（输出到 apps/miniprogram/dist/build/mp-weixin）
npm run build:mp-weixin -w @tdcharge/miniprogram
```

3. 打开**微信开发者工具** → 导入项目 → 选择上述 `mp-weixin` 输出目录 → 填入通达集团小程序 AppID（本地体验也可勾选「不校验合法域名」进行局域网联调）。

---

## 三、类型检查、自动化测试与硬件模拟联调

### 1. 全仓类型检查与测试套件

```bash
cd E:\通达充电桩计费项目\code

# 全部 5 个 workspace 静态类型检查
npm run typecheck

# 全部单元测试 + T1–T6 实验室端到端仿真回归（8 个测试集 / 61 项测试）
npm test
```

其中 `apps/server/src/e2e/lab-t1-t6.test.ts` 完整覆盖实施计划书要求的 6 项实验室准入用例：
- **T1 / T2**：4 从站（`01/02/03/04`）Modbus-RTU 总线轮询、掉电表底保留与分闸自锁、孤儿合闸强制分闸；
- **T3 / T5**：白名单鉴权 + JWT + 预付下单 + 跨 `10:00` 市电/光伏边界切片计费 + 原路退差 + 月结报表核对；
- **T4**：带载后拔枪降至 `<50W` 持续 15 分钟自动断电结算退差；
- **T6**：网关离线 15 秒合闸超时自动保护性分闸 + 100% 全额原路退款（确定性单号 `RF_<orderNo>`）。

### 2. 本机已装 MySQL（非 Docker）直连初始化与切换

如果本机已运行 Windows/Linux 原生 MySQL 8.0/8.4（已占用 `3306` 端口），直接复用本机库即可，无需启动 Docker MySQL：

- **方式一（Windows 一键脚本，推荐）**：双击或终端运行 `scripts\init-local-mysql.cmd`，按提示输入本机 MySQL `root` 密码，脚本会自动创建 `tdcharge` 库与用户、导入 `0001_init.sql` 与 `0002_demo_seed.sql`、生成本地 `.env` 并重启后台服务切至 MySQL 持久化模式。
- **方式二（HeidiSQL / Navicat 手动导入）**：
  1. 新建数据库 `tdcharge`（字符集 `utf8mb4`，排序规则 `utf8mb4_0900_ai_ci`）及对应账号；
  2. 依次导入执行 `apps/server/drizzle/0001_init.sql`（9 张核心表）与 `apps/server/drizzle/0002_demo_seed.sql`（预置 4 台桩、默认电价、管理员 `TD999` / 财务 `TD888` / 3 名员工及演示订单）；
  3. 复制 `.env.example` 为 `.env`，修改 `STORE_DRIVER=mysql` 与 `DATABASE_URL`，以 `node --env-file-if-exists=..\..\.env dist\index.js` 启动后端即可。

### 3. 本地容器（MySQL 8.0 + EMQX 5.8）与硬件模拟器联调

```bash
# 1. 启动本地开发版 MySQL 8.0 与 EMQX 5.8（管理台 http://127.0.0.1:18083）
docker compose -f deploy/docker-compose.dev.yml up -d

# 2. 初始化 9 张表结构
docker exec -i tdcharge-mysql-dev mysql -utdcharge -ptdcharge_dev_password tdcharge < apps/server/drizzle/0001_init.sql

# 3. 启用 MySQL + MQTT 模式启动后端（PowerShell 示例）
$env:STORE_DRIVER="mysql"
$env:DATABASE_URL="mysql://tdcharge:tdcharge_dev_password@127.0.0.1:3306/tdcharge"
$env:MQTT_ENABLED="true"
$env:MQTT_BROKER_URL="mqtt://127.0.0.1:1883"
node apps/server/dist/index.js

# 4. 另开终端运行本地 MQTT 断路器模拟器（支持正常 7kW、拔枪 0W、掉电记忆、离线无 ACK）
node tools/mqtt-simulator/dist/cli.js --help
```

---

## 四、环境变量说明（`.env`）

复制 `.env.example` 为 `.env` 后按环境填写（**严禁将 `.env` 与商户私钥 `.pem` 提交至代码仓库**）：

| 变量名 | 默认值 / 示例 | 说明 |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` / `production` | 运行环境；`production` 下默认启用 `mysql`、`MQTT` 与严格 JWT 鉴权 |
| `PORT` | `3000` | 后端 Fastify HTTP 监听端口 |
| `STORE_DRIVER` | `memory` / `mysql` | 存储引擎：`memory`（本地演示）或 `mysql`（Drizzle MySQL 8.0 持久化） |
| `DATABASE_URL` | `mysql://tdcharge:xxx@mysql:3306/tdcharge` | MySQL 8.0 连接串（`STORE_DRIVER=mysql` 时必填） |
| `JWT_SECRET` | 32 位以上随机字符串 | HS256 JWT 签发与校验密钥（生产务必更换高强度随机串） |
| `ADMIN_WEB_PASSWORD` | `tdcharge-admin` | PC 管理后台登录口令（生产务必修改） |
| `MQTT_ENABLED` | `false` / `true` | 是否连接 EMQX MQTT Broker（`production` 自动开启） |
| `MQTT_BROKER_URL` | `mqtt://emqx:1883` | EMQX 连接地址 |
| `MQTT_USERNAME` / `MQTT_PASSWORD` | `svc_tdcharge_core` / `***` | 后端核心控制服务在 EMQX 的专属账号密码 |
| `WECHAT_PAY_MODE` | `mock` / `apiv3` | `mock` 为本地沙箱；真金生产切为 `apiv3` |
| `WECHAT_APP_ID` / `WECHAT_MCH_ID` / `WECHAT_MCH_SERIAL_NO` / `WECHAT_APIV3_KEY` / `WECHAT_PRIVATE_KEY_PATH` | 通达集团直连商户号参数 | 微信支付 APIv3 签名与回调解密参数（仅 `apiv3` 模式需要） |
| `WECHAT_NOTIFY_URL` / `WECHAT_REFUND_NOTIFY_URL` | `https://charge.xxx.com/api/v1/wechat/...` | 已 ICP 备案的 HTTPS 支付与退款异步回调地址 |

---

## 五、单机 2C2G 生产环境部署指南

推荐配置：阿里云/腾讯云轻量服务器 **`2 vCPU / 2GB RAM / 40GB SSD`**（Ubuntu 22.04/24.04 LTS），建议配置 `2GB Swap` 安全垫。通过 `deploy/mysql/my-2c2g.cnf` 与容器内存硬限额，整机常驻物理内存控制在 **`< 1.0 GB`**。

### 部署步骤

1. **准备服务器基础环境**
   - 安装 Docker Engine 与 Docker Compose v2；
   - 防火墙/安全组仅放行：`80/tcp`、`443/tcp`、`1883/tcp`（或 `8883/tcp` MQTT/TLS）及 SSH 管理端口，**严禁对外暴露 `3306` MySQL 端口**。

2. **上传代码与配置证书**
   - 将 `code/` 目录部署至服务器（如 `/opt/tdcharge`）；
   - 复制 `.env.example` 为 `.env`，填入生产高强度 `JWT_SECRET`、`ADMIN_WEB_PASSWORD`、`DATABASE_URL`、`MQTT_*` 与通达集团微信商户号 `WECHAT_*` 参数；
   - 将域名 SSL 证书（`fullchain.pem` / `privkey.pem`）放至 `deploy/certs/`，微信支付商户私钥放至 `WECHAT_PRIVATE_KEY_PATH` 指定路径；
   - 修改 `deploy/nginx/conf.d/charge.conf` 中的 `server_name` 为甲方已备案二级域名（如 `charge.tongda-group.com`）。

3. **构建生产产物（含 PC Web 静态资源与后端 `dist`）**

```bash
cd /opt/tdcharge
npm ci
npm run build -w @tdcharge/shared
npm run build
```

4. **启动生产容器编排**

```bash
# 确保在 docker-compose.prod.yml 中按实际路径挂载 /opt/tdcharge 与 deploy/certs
docker compose -f deploy/docker-compose.prod.yml up -d
docker compose -f deploy/docker-compose.prod.yml ps
```

5. **初始化 MySQL 8.0 表结构**

```bash
docker exec -i tdcharge-mysql mysql -utdcharge -p"$MYSQL_PASSWORD" tdcharge < apps/server/drizzle/0001_init.sql
```

> 首次以 `STORE_DRIVER=mysql` 启动后端时，`DrizzleMysqlTongdaStore.seedIfEmpty()` 会在空库状态下自动写入 3+1 台桩台账（`TD-AC01`～`TD-AC03`、`TD-SPARE04`）与第 1 版默认光伏电价配置；随后通过管理员账号或 SQL 录入通达集团首批管理员与员工白名单即可。

6. **配置 EMQX 一机一密与 ACL**
   - EMQX 已挂载 `deploy/emqx/acl.conf` 并关闭匿名登录（`EMQX_ALLOW_ANONYMOUS=false`）；
   - 在 EMQX 中创建后端服务账号 `svc_tdcharge_core` 与车棚网关账号（用户名等于 `endpoint_sn`，如 `USR-GW-TD01`），网关仅允许读写自身 `tdcharge/v1/gw/${username}/...` 命名空间。

7. **配置每日凌晨自动备份（crontab）**

```bash
chmod +x /opt/tdcharge/deploy/scripts/backup-mysql.sh
# 添加到 root crontab（每日 03:00 自动压缩备份并保留最近 30 天）
# 0 3 * * * MYSQL_PASSWORD='你的密码' /opt/tdcharge/deploy/scripts/backup-mysql.sh >> /var/log/tdcharge-backup.log 2>&1
```

8. **上线与硬件样机核验**
   - 验证公网健康接口：`curl https://<你的二级域名>/api/health` 返回 `{"status":"ok",...}`；
   - 样机断路器到货后，按实测寄存器地址核对 `apps/server/config/modbus-register-map.json`（无需改业务代码），确认掉电表底不归零、来电保持分闸后即可批量安装投运。

---

## 六、常见问题排查

1. **运行 `node apps/server/dist/index.js` 报找不到 `@tdcharge/shared` 模块**
   - 原因：`packages/shared/dist` 尚未构建。执行 `npm run build -w @tdcharge/shared` 后重试即可。
2. **本地打开 `http://127.0.0.1:5174/` 显示无法连接**
   - 检查端口监听：`netstat -ano | findstr ":3000 :5174"`，或直接执行 `scripts\start-demo.cmd` 重新拉起后台服务，查看 `logs\server.err.log` 与 `logs\admin-web.err.log`。
3. **开发联调时想禁用真实微信支付或 EMQX**
   - 在 `.env` 中保持 `WECHAT_PAY_MODE=mock`、`MQTT_ENABLED=false`、`STORE_DRIVER=memory`，即可零外部依赖本地运行全部页面和 API。
