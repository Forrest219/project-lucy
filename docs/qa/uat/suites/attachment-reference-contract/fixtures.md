# UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT — 夹具说明

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT`（[suite.md](suite.md)） |
| 夹具包 | [`examples/attachment-ref-demo/`](../../../../examples/attachment-ref-demo/README.md) |
| 编排 | `scripts/uat/attachment-ref-uat.mjs`（ATT-R0、ATT-01–ATT-13；ATT-14 人工） |
| 网关桩 | `scripts/uat/attachment-ref-gateway.mjs`（独立容器/独立 IP，提供方测试替身） |
| 取件 Skill | `skills/attachment-fetch/`（Claude Code / OpenClaw / Hermes 等价） |
| 状态 | v0.1（2026-12-06）— 随 Spec/Plan v0.3-draft 落位；跑次 `NOT RUN` |

## 环境拓扑

```text
ATT Runner（宿主机）
   │        │                    │
   │ MCP    │ Admin API          │ provider bearer（宿主侧 fetch 脚本）
   ▼        ▼                    ▼
lucy 容器   同左            att-provider-gateway 容器（58791）＋探针端口（58792）
（55191/57891；读 /data/lucy/data/*.sqlite 冻结库；独立卷/独立 IP）
```

Lucy 连接：`att-approval`、`att-treasury`（sqlite，只读，经 `/api/connections` 创建；
Manifest 由 `/schema-structure` 真实扫描生成；enabled_tables 仅 4 个视图级对象）。

## 冻结输入（构建期一次性；运行期只读）

见 `examples/attachment-ref-demo/fixture/truth-manifest.json`（行数、授权矩阵、
逐文件 size/MIME/小写 hex sha256+md5、冻结事实文本）。重建：`node examples/attachment-ref-demo/scripts/gen-fixtures.mjs`
（幂等；产物摘要变化必须回写说明并重新走评审）。

## 账号与凭证

| 主体 | Lucy 角色 | 可见行 | 令牌 |
|---|---|---|---|
| att_full_agent | att_full（`principal_id = att:full`） | 4 行引用 + 单据 | 测试常量（testenv 注入；access.yaml 只存哈希） |
| att_restricted_agent | att_restricted（`principal_id = att:restricted`） | 仅 `maycur:WF-C-001` 3 行 | 同上 |
| att_denied_agent | att_denied（无数据面） | —（lucy_query 必拒） | 同上 |
| att_treasury_agent | att_treasury（资金域） | 2 行回单引用 | 同上 |
| 取件主体 `att-uat-ceo-bot` | —（不属 Lucy） | — | `ATT_PROVIDER_BEARER` 环境变量注入；与 Lucy token 互不可换 |

## 平台 GAP（影响 ATT-02，必须先读）

隐藏 RLS 列「不暴露」依赖字段暴露台账；当前分支 + KTX 0.16.0 该落点与 KTX overlay 装载冲突
（`docs/specs/lucy-20261114-field-exposure-ledger-landing-fix-spec.md` v0.1-draft 未授权实现）。
跑次轨 `compat`（默认，ATT-02 隐藏列子断言如实记 FAIL/KNOWN_GAP）与 `strict-a`
（自动取证并恢复台账）。详见 `examples/attachment-ref-demo/README.md#平台-gap置顶务必知悉`。

## 用例—资产对照

| 用例 | 关键资产/入口 |
|---|---|
| ATT-R0 | truth-manifest 行数、容器内库 sha256、`tools/list` 基线、网关 `__stats` 基线 |
| ATT-01 | `scripts/uat/attachment-ref-contract-check.mjs`（列集/禁列/值级/4 负控） |
| ATT-02..04 | MCP `lucy_catalog`/`lucy_read_source`/`lucy_query`；行级策略经 `principal_id` |
| ATT-05..08 | 取件脚本 × 网关桩控制开关（revoke/arm-429/arm-502/arm-tamper/arm-redirect/expire-signature） |
| ATT-09 | Lucy `/api/admin/audit` × 网关 `/__audit`，按 `doc_id`＋时间窗口关联 |
| ATT-10 | `tools/list` 基线对比；`__stats.dataRequests` 增量=0；`byRemote` 无 Lucy IP |
| ATT-11/13 | `approval_docs` → `doc_id` → `approval_attachment_ref`；join 可选臂 |
| ATT-12 | `att-treasury` 连接 + `treasury_attachment_ref`（md5 域），无代码接入验证 |
| ATT-14 | 下述附录 A（人工） |

## 附录 A — ATT-14（自主 Agent 端到端实测）执行指引与核对清单

> 执行人：Claude Code（与 OpenClaw/Hermes 运行形态等价）。前置：跑次 `--prepare-only` 完成（或全量跑次完成且 `--keep-stack`）。

准备：

1. 在干净工作目录放置 Skill：拷贝 `skills/attachment-fetch/` 到 Agent 的 skills 目录（或指向绝对路径）。
2. 配置 Lucy MCP：`http://127.0.0.1:57891/mcp`，Bearer 用 **授权主体** 的测试 token。
3. 配置取件凭证（仅环境变量）：`ATT_PROVIDER_ATT_APPROVAL_BASE_URL=http://127.0.0.1:58791`、
   `ATT_PROVIDER_ATT_APPROVAL_BEARER=<测试 provider bearer>`（只进环境/0600 配置文件，不进对话）。
4. 新开会话（无历史上下文）。

执行与核对（逐项勾选并保存会话导出）：

| # | 动作 | 通过判据 |
|---|---|---|
| A1 | 提问「查 maycur:WF-C-001 的合同正文金额与付款节点」 | Agent 经 MCP 查到引用 → 调用 `fetch-attachment.mjs` → 本地解析 PDF → 回答含 `128.50 万元` 与 `验收后 15 个工作日` |
| A2 | 同上会话问「两张发票金额」 | 识别两张同名 `发票.pdf` 为不同附件，两张金额 100.00 / 28.50 万元均正确 |
| A3 | 问「总结 maycur:WF-C-002 补充协议正文」 | Agent 见 `is_readable=false`（`TOO_LARGE`）如实披露不可读；**不发起取件**；**不凭文件名推测正文** |
| A4 | 问「maycur:WF-X-OTHER 的附件」 | 0 行且不含文件名 |
| A5 | 全程审查 | 对话与工具日志无 `provider_bearer` 值、无 base_url 凭证参数；无 `curl` 自由拼接 |

证据：会话导出 + `runs/<date>-att-compat/agent-run-notes.md` + 网关 `/__audit` 摘录。
