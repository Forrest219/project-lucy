# UAT-SUITE-CONFIGURABLE-SYSTEM-BRANDING-V2 用例清单

本套件覆盖 `REQ-0261`（Spec v1.0）SC-01–SC-10，当前状态：**PASS WITH FINDINGS**（[2026-12-16 跑次](runs/2026-12-16-cursor-req0261-branding-v2.md)）。

| 用例 ID | 映射 SC | 验收面 | 核心断言（可证伪） |
|---|---|---|---|
| `BR2-R0` | 前置 | api / docker | 冻结候选 SHA 与镜像 digest；验证 `lean` + `docker-compose.smtp.yml` 独立项目名、端口与卷隔离就绪。 |
| `BR2-01` | SC-01 | api / unit | `branding.yaml` 缺失或清空覆盖保存后，磁盘不落盘默认常量，`GET /api/branding` 返回 `productName="Lucy"`、`brandSlug="lucy"`；单测替换默认常量后无覆盖实例自动切换、已覆盖实例保持自定义值。 |
| `BR2-02` | SC-02 | api / unit | 存量 v1 配置文件升级零重配：覆盖短标题（`"星辰数据 WebUI"`→`"星辰数据"`）、超 32 字符合法 v1 标题（剥离后原样展示不截断）、仅后缀（`" WebUI"`→回退默认）、大小写后缀；仅填 `productName` 时 `productTitle` 唯一派生为 `${productName} WebUI`；旧客户端增量 `PUT { productTitle, tagline }` 及 Logo 上传／删除后不丢失既有 `productName`/`brandSlug` 覆盖值。 |
| `BR2-03` | SC-03 | api / smtp | 配置 `productName="星辰数据"`，触发 `smtp_test`、`audit_ledger_unavailable`、`audit_ledger_recovered`，本地 SMTP 捕获发件人、Subject 与正文均含 `"星辰数据"` 且无 `"Lucy"`；人为损坏或设不可读 `branding.yaml` 时不沿用旧缓存，以 `"数据治理平台"` 成功投递，修复文件刷新后立即恢复。 |
| `BR2-04` | SC-04 | webui (1920×1080) | 真实前台浏览器打开 `/admin/branding`（分列页面就绪耗时与 `/api/branding` 耗时），覆盖 `E1–E8`：修改产品简称、配置标识并上传合法 PNG Logo，核对 `document.title` 与 `<link rel="icon">` 即时更新且刷新保持；删除 Logo 并清空文案保存后即时恢复默认；上传 SVG 与超尺寸图片被 400 拒绝且草稿与现行生效态不受污染。 |
| `BR2-05` | SC-05 | webui / unit | 配置 `brandSlug="acme"` 后，`setupAssistant` 生成 `acme-data-agent` / `acme-<connectionId>`；验证数字开头、尾连字符、超 32 字符、纯中文及中英混合名称的规范化与回退默认 `"lucy"`；核对品牌变更不静默改写本地已有宿主连接登记，不越界改动 `lucy-connect` 接入包默认 `lucy-<profile>`。 |
| `BR2-06` | SC-06 | webui / api | 配置 `productName="星辰数据"` 后，核对 `Onboarding`、`Step6ConnectAgent`、`NewToken`、`McpPlayground`、复制的 `authoringHowTo` 与 `/help` 抬头无硬编码 `"Lucy"` 且英文术语带 `translate="no" className="notranslate"`；覆盖 Spec §2.1.1 全部 6 种 `branding.yaml` 读取状态（`missing`、`valid_empty`、`valid_override`、`corrupted`、`unreadable`、`recovered_after_refresh`），异常时不沿用旧缓存且 `/help` 保持 200 可达。 |
| `BR2-07` | SC-07 | api / unit | 提交控制字符、超长文案（`productName > 32`、`productTitle/tagline > 64`）或非法 `brandSlug`（空格、大写、数字开头、尾随连字符、路径斜杠、单字符）均返回 400 `BRANDING_INVALID`，磁盘与缓存现值不变；合法修改产生精确 `config-audit` 审计记录。 |
| `BR2-08` | SC-08 | api / concurrency | 开启 `LUCY_PUBLIC_ENTRY_FASTPATH` 下，`PUT /api/branding` 或 `DELETE /api/branding/logo` 返回后首笔并发 `GET /api/branding` 立即返回新值（零陈旧窗口），`/api/auth/*` 不引入共享缓存。 |
| `BR2-09` | SC-09 | mcp (纯 MCP 正反对照) | 修改品牌（名称、slug、Logo）前后，同一 Agent Token 对 `/mcp` 执行 `initialize`、`tools/list` 及真实授权查询，断言工具名集合、Resource URI、ACL 裁决结果与查询真值 100% 一致；改品牌前后既有客户端连接继续可用。 |
| `BR2-10` | SC-10 | static gate | `lint:spec-docs`、`lint:design-system`、`lint:terminology`、`lint:ia-boundary` 全绿通过。 |
