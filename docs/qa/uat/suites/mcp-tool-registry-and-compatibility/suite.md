# UAT-SUITE-MCP-TOOL-REGISTRY — 单一工具注册表与 MCP 协议无感去代号

| 元数据 | 内容 |
|---|---|
| 需求 | REQ-0252 · [Spec](../../../../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) · [Plan](../../../../plans/lucy-20261212-mcp-tool-registry-and-compatibility-plan.md) |
| 当前判定 | **PASS WITH FINDINGS** · v1.0（2026-12-19 [跑次报告](runs/2026-12-19-tier2-s5-docker-uat/report.md) · [S5 收口记录](../../../../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)；S5｜功能合同已收口；保留 Finding：本机沙箱 Chromium 受限未执行前台浏览器渲染，隔离容器无业务库；≠ 可上线；≠ 发布取证） |
| 必做面 | MCP · WebUI · strict · Docker lean |
| 性能 | `mip local` · SC-09 对照切换前后代表题往返次数与耗时，完整 MIP 由发版候选统一执行 |

## 执行顺序

1. **R0 环境与基线冻结**：启动隔离 Docker lean 栈，冻结镜像摘要、Git SHA、存量 v2 `access.yaml`（含 `demo_readonly` 等旧名角色）及品牌配置 `branding.yaml`。
2. **默认 `canonical` 与 `legacy` 逃生（SC-01～SC-03）**：验证未带自定义头默认进 `canonical`（零 `lucy_*`/`kx_*`/`sl_*`）、`X-MCP-Tool-Profile: legacy` 逃生、非法头 `400 INVALID_TOOL_PROFILE_HEADER` 与会话中途换头 `400 TOOL_PROFILE_MISMATCH` fail-closed、存量只读角色最小主能力准入与子视图裁剪（含空已授集 fail-closed），以及协议控制键白名单合一与业务字段零篡改。
3. **跨别名幂等、预算恒等与安全红线（SC-04～SC-08）**：验证新旧名 `dry_run→commit` 单次认领与崩溃重放、撤权即时生效、预算票据恒等、`AbsoluteDeny` 与 `skill://` 双轨同权，以及 `data_schema_get` 批量读＋`REQ-0278`/`REQ-0282` 零回归。
4. **全响应面派生、存量规程桥接与 WebUI 双轨保真（SC-09～SC-12）**：验证 `serverInfo.name === "semantic-mcp-gateway"`、`originLayer === "mcp_gateway"`、品牌正交、旧名 Skill/Wiki 映射桥、同 `capability_id` 追踪归因，以及前台浏览器 `/admin/roles/*` 双轨读写与干净写窗（`E1`–`E18`）。

## 用例清单

| 用例 ID | 关联 SC | 验证要点 |
|---|---|---|
| MTR-01 | SC-01 | 默认 `canonical` 无感问数（零旧名）与 `legacy` 逃生精确暴露；非法 profile 头 400 fail-closed |
| MTR-02 | SC-02 | 存量 `access.yaml` 最小主能力准入与子视图不扩权；`obs_status_get`/`obs_inventory_list` 空参裁剪并标 `ungranted_omitted` |
| MTR-03 | SC-03 | 协议控制键白名单同值合一、异值冲突拒绝；业务列名 `camelCase` 与 YAML/MD 正文逐字符原样保留 |
| MTR-04 | SC-04 | 跨别名持久操作单次认领与崩溃重放，落入同一稳定 `operation_namespace_id` |
| MTR-05 | SC-05 | 同键异参/换 action 冲突阻断；预演后撤权或过期不可凭旧 `plan_id` 提交 |
| MTR-06 | SC-06 | `data_template_run` 与新旧别名预算档位、容量租约恒等，只扣一次票据 |
| MTR-07 | SC-07 | 6 个 `AbsoluteDeny` 与坏注册表防护；`skill://` 与 `lucy-skill://` 双向同权裁决 |
| MTR-08 | SC-08 | 会话生命周期、内联开题、`data_schema_get` 1–4 表批量读及 `REQ-0278`/`REQ-0282` 零回归 |
| MTR-09 | SC-09 | 同身份切换前后代表题真值一致、无新增强制前置调用、多表读往返净减少 |
| MTR-10 | SC-10 | `serverInfo.name`、三路 `instructions`、错误/续查/歧义回执工具名同源派生与 `branding.yaml` 正交 |
| MTR-11 | SC-11 | 内置 `skills/` 旧名清零；客户私有旧名 Skill 经映射桥一次成交；追踪归入同一 `capability_id` |
| MTR-12 | SC-12 | WebUI `/admin/roles/*` 双轨读写零伪脏状态、干净写窗即时生效及前台浏览器 `E1`–`E18` 分列计时 |

## 证据与总判定

按[测试台约定](../../CONVENTIONS.md)判定：保留双 profile `tools/list` 快照、审计与预算记录、独立 SQL 真值、前台浏览器截图与分列计时。逐项全过且清理完成才可登记 PASS。
