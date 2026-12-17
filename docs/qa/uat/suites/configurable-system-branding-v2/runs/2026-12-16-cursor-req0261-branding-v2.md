# UAT-SUITE-CONFIGURABLE-SYSTEM-BRANDING-V2 跑次报告（2026-12-16）

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-CONFIGURABLE-SYSTEM-BRANDING-V2 跑次报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-16 |
| 撰写人 | Cursor |
| 委托人 | xingchen |
| 基于材料 | Spec v1.0 SC-01–SC-10；Plan v1.0；suite.md／cases.md；独立 Docker lean＋SMTP 实测 |
| 适用范围 | REQ-0261 测试台正式跑次；不代替远端 CI、发布取证或上线授权 |
| 输出位置 | `docs/qa/uat/suites/configurable-system-branding-v2/runs/2026-12-16-cursor-req0261-branding-v2.md` |
| 结果 | **PASS WITH FINDINGS** |
| 候选 | 工作区 `feat/v043-req0261-branding-v2`，HEAD `32c5294748d318eeb0d78949d61567670a523a77`，工作区有未提交实现；镜像 `project-lucy:req0261-uat` `sha256:2767e58c3244e256f74c35d3ccf83eaa9535f03a2d2d1fe7faec26a7dbe1ab5b` |
| 环境 | 独立 compose 项目 `lucy-uat-req0261`；lean；`docker-compose.demo.yml`＋`docker-compose.smtp.yml`＋`docker-compose.smtp-ca.yml`＋私有 override；复用 named volume `lucy-uat-req0261_lucy-demo-data` |
| 入口 | WebUI `http://127.0.0.1:55261`；MCP `http://127.0.0.1:57961/mcp`；Mailpit UI `127.0.0.1:8026` |
| 身份 | 管理员 `owner`；MCP Token 仅存私有文件，不入库 |
| MIP | `exempt`：品牌文案／Logo／邮件模板不改 MCP 查询执行算法；SC-09 仍做改名前后纯 MCP 对照 |
| 远端 CI | **NOT RUN**（未推送） |

## 浏览器与 API 分列计时

真实前台 Chromium，视口 `1920×1080`。计时终点为品牌外观页 `h1`「品牌外观」与「保存品牌文案」可见。浏览器 API 列为同一次硬刷新中 `/api/branding` Resource Timing；主机 API 列为独立 `GET /api/branding`。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 56 ms | 14.4 ms |

原始观测：

- 硬刷新 `domContentLoadedEventEnd`／`loadEventEnd`＝56 ms。表内浏览器耗时取 DCL。
- 同窗浏览器 `/api/branding` 两次：8.5 ms（start 70 ms）与 14.4 ms（start 82 ms）。表内 API 耗时取较慢一次。
- 主机独立 `GET /api/branding` 7 次：`[15.7, 2.2, 2.0, 1.7, 1.5, 4.4, 1.6]` ms，中位 2.0 ms。
- 主机 `GET /api/help/handbook` 5.0 ms。
- 以上为当次本机实测，不是预算门禁。

## MCP 计时

| MCP 计时 | 场景 | 对照耗时 | 候选耗时 |
|---|---|---|---|
| MCP 计时 | initialize | 28.4 ms | 11.4 ms |
| MCP 计时 | tools/list | 42.0 ms | 18.0 ms |
| MCP 计时 | lucy_query | 630.8 ms | 697.3 ms |
| MCP 计时 | lucy_catalog | 22.7 ms | 41.2 ms |

对照＝改品牌前；候选＝`PUT` 北辰数据／`north` 后。同一 Token。查询 sha256 前后均为 `cbfe89b9708347b1762299c61d904e9e3755f5e5b3bd29143f934ba19e9d86ab`，`isError=false`。`mip exempt`，本表只记录 SC-09 对照，不主张 MIP 性能预算。

## 逐用例

| 用例 | 结果 | 证据要点 |
|---|---|---|
| BR2-R0 | **PASS** | health 200，`lucyVersion=0.43.0`，`gitSha=32c52947…`，ktx ready；容器 healthy；卷保留；共享 demo `compose-lucy-1` 仍 healthy，未改 `project-lucy:demo` |
| BR2-01 | **PASS** | 清空覆盖并删除 Logo 后 GET 返回 `Lucy`／`lucy`；磁盘 `productName/productTitle/tagline/brandSlug` 为空字符串，默认常量未落盘。浏览器 E2 同步看到默认字母标识、`Lucy WebUI`、`/favicon.ico` |
| BR2-02 | **PASS** | 存量 v1 `星辰数据 WebUI` 派生 `productName=星辰数据`；34 字符合法 v1 标题原样保留；增量 PUT 与 Logo 上传／删除后 `productName`／`brandSlug` 覆盖值保留；仅填简称时标题派生为 `${productName} WebUI` |
| BR2-03 | **PASS** | SMTP 测试邮件 From／Subject／正文为「星辰数据」且无 `Lucy`；账本事故／恢复邮件主题为「星辰数据 审计账本不可用／已恢复」；损坏与不可读时测试邮件回退「数据治理平台」，`/help` 200 且抬头为中性「系统使用与运维手册」；修复并刷新后恢复「星辰数据」 |
| BR2-04 | **PASS** | 前台 1920×1080 覆盖 E1–E8，见下节。非法 slug、SVG、200×200 PNG 被拒绝，草稿与现行 Logo／标题不受污染 |
| BR2-05 | **PASS** | 空 slug 时 `Acme Data`→`acme-data`，`123星辰`／`星辰数据`→`lucy`，`Acme9-`→`acme9`，`Acme Data Platform Name`→`acme-data-platform-name`。Token 配置片段含 `acme-data-agent`，不含 `lucy-data-agent`。Step6 片段为 `acme-demo-mysql`。`client-skills/lucy-connect` 未改 |
| BR2-06 | **PASS** | Overview／Step6／NewToken／Playground／复制出的 Schema 编写说明／`/help` 抬头无产品词 `Lucy`。6 态 help：missing／valid_empty 抬头 `Lucy WebUI · …`；valid_override／恢复后 `星辰数据 WebUI · …`；corrupted／unreadable 中性抬头且 200。异常态不沿用旧缓存 |
| BR2-07 | **PASS** | 控制字符、超长文案、非法 slug 均 400 `BRANDING_INVALID`；磁盘与生效视图不变；合法修改有 config-audit |
| BR2-08 | **PASS** | `LUCY_PUBLIC_ENTRY_FASTPATH` 默认开启（仅 `0` 关闭）。`PUT` 屏障品牌／`barrier` 后首笔 GET 立即返回新值，PUT 5.3 ms、首笔 GET 6.3 ms |
| BR2-09 | **PASS** | 改名前后 tools／resources／access 角色与连接／查询真值一致。工具名仍为 `lucy_*` 等协议名 |
| BR2-10 | **PASS** | `lint:spec-docs`、`lint:design-system`、`lint:terminology`、`lint:ia-boundary` 通过 |

BR2-05 首轮复跑曾因签发参数 `expires_in=1d` 返回 400，且超 32 字简称被合同拒绝后误判 slug。按合同用 `expires_in=30d` 并只断言可保存名称后复验通过。超 32 字简称 400 归 BR2-07。

## E1–E8

| 状态 | 结果 | 观察 |
|---|---|---|
| E1 首访 | **PASS** | 表单、默认值提示、侧栏／登录预览、自定义 Logo 48×48、两组各一个 primary、slug 预览 `acme-data-agent`。截图 [E1](2026-12-16-branding-e1.png) |
| E2 空／默认 | **PASS** | 恢复默认 Logo 后 favicon 立即回到 `/favicon.ico`；清空文案保存后标题 `品牌外观 · Lucy WebUI`，磁盘空覆盖。截图 [E2](2026-12-16-branding-e2.png) |
| E3 加载 | **PASS** | 限速下保存出现 `保存中…`、`aria-busy=true`、`正在保存更改…`、按钮禁用；上传出现 `上传中…`、`aria-busy=true`、按钮禁用 |
| E4 错误 | **PASS** | 非法 slug 提示「须为 2–32 位小写字母开头…」；SVG 提示不支持 SVG／WebP；超尺寸提示当前 200×200。现行 Logo 仍 48×48，标题仍 `星辰数据 WebUI`。截图 [E4](2026-12-16-branding-e4.png) |
| E5 成功 | **PASS** | 上传合法 PNG 后状态、预览、favicon `?v=<updatedAt>` 立即更新；保存成功后无待保存更改 |
| E6 部分 | **PASS** | 仅改产品简称 `星河数据` 后标题仍为 `星辰数据 WebUI`，Logo 仍自定义 |
| E7 主动作 | **PASS** | Logo 组 primary 为「更换 Logo／上传 Logo」；文案组 primary 为「保存品牌文案」；「恢复默认 Logo」为次级；页头无额外 primary |
| E8 决定信息 | **PASS** | 默认值、位图规格、将生成的 `acme-data-agent` 在页内可见 |

登录页标题为 `星辰数据 WebUI`，符合登录／概览首屏只用 `productTitle` 的合同。

## 展示面抽查

- NewToken 生成页：`Token 已生成`、`返回 Agent 详情` 已 `translate="no"`／`notranslate`；片段 `acme-data-agent`；无产品词 `Lucy`。未保存含 Token 的截图。
- Step6：无产品词 `Lucy`；英文术语 miss 为空。占位符 `<YOUR_LUCY_AGENT_TOKEN>` 是大写凭据占位，不是产品名。
- Playground 标题 `MCP 调试台 · 星辰数据 WebUI`，无产品词 `Lucy`。
- 复制 Schema 编写说明含「星辰数据」，不含 `Lucy`。
- `/help` 抬头 `星辰数据 WebUI · 系统使用与运维手册`，H1 仍为中性「系统手册」。截图 [help](2026-12-16-help-header.png)。

## Findings

1. `/help` 手册正文与侧栏目录仍保留既有手册原文中的 `Lucy`（如「Lucy 权限」）以及未包 `translate="no"` 的 `Schema`／`YAML`／`Agent`／`MCP`。本套件合同断言是 `/help` 抬头与 6 态回退，不把手册正文全局替换列入本条出口。
2. 远端 CI 未跑。按日常 CI 约定，推送前只完成本地门禁；本跑次不代替 `spec-and-webui` 等远端作业。
3. 首轮 API 跑次因保留卷已有覆盖、账本注入方式不足，BR2-01／BR2-03 曾 FAIL。最终镜像上的清空保存、账本事故邮件与 6 态 help 已重跑通过。旧 `inbox/` 记录不作为本报告结论。

## 清理

会话结束对 `lucy-uat-req0261` 执行 `docker compose down`，保留 named volume；停止独立 Mailpit 容器。共享 `compose` 未动。品牌现场恢复为 `星辰数据`／`acme` 与自定义 Logo，便于复用该卷，不作为默认占位证据。默认占位证据以 BR2-01／E2 当时磁盘与页面为准。
