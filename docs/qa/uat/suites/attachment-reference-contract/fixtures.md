# UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT — 夹具说明

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT`（[suite.md](suite.md)） |
| 夹具包 | [`examples/attachment-ref-demo/`](../../../../examples/attachment-ref-demo/README.md)（现存文件对应历史 `v0.3-draft` 跑次；待 `v0.5-draft` 重新放行后按下方升级清单改造） |
| 编排 | `scripts/uat/attachment-ref-uat.mjs`（ATT-R0、ATT-01–ATT-13；ATT-14 人工） |
| 网关桩 | `scripts/uat/attachment-ref-gateway.mjs`（独立容器/独立 IP，提供方测试替身） |
| 客户端取件包 | 现暂位于 `skills/attachment-fetch/`（`v0.5-draft` 规划获授权后迁出 Lucy 服务端 `skills/` 至独立客户端分发目录） |
| 状态 | v0.2（2026-12-07 同步 Spec/Plan/Suite `v0.5-draft`）— 历史 `2026-12-06` 跑次基于 `v0.3-draft`（PASS WITH GAP，见 [compat](runs/2026-12-06-att-compat.md) / [strict-a](runs/2026-12-06-att-strict-a.md)）；`v0.5-draft` 暂不放行，夹具改造与复跑待二次审阅授权 |

## 目标环境拓扑（`v0.5-draft` 共享栈对照形态）

```text
ATT Runner（宿主机）
   │                      │                    │
   │ MCP（普通业务+Bot）   │ Admin API（标准）  │ provider bearer（独立客户端脚本）
   ▼                      ▼                    ▼
lucy 容器                 同左            att-provider-gateway 容器（58791）＋探针端口（58792）
（55191/57891；独立只读卷：普通业务库 biz-normal + 独立附件库 att-approval / att-treasury）
```

## 冻结输入与 `v0.5-draft` 夹具升级清单（重新放行后实施）

现存 `v0.3-draft` 冻结真值见 `examples/attachment-ref-demo/fixture/truth-manifest.json`。按 `v0.5-draft` 与 [2026-12-07 交叉审阅](../../../../reviews/2026-12-07-req0201-cross-review.md) 要求，重新获批后夹具须同步完成 5 项改造再复跑：

1. **废止 `_exposure` 台账与 `principal_id` 隐藏列**：将 `approval_attachment_ref`／`approval_docs` 拆为方案 B1 按主体独立只读视图（严格 16 列，无 `principal_id`，删除 `project-template/field-exposure/`），修复旧夹具 `approval_docs` 对 `att_restricted` 给 `row_access: all` 泄漏 `maycur:WF-X-OTHER` 的缺陷。
2. **补齐普通业务对照连接与角色**：增加 `biz-normal` 常规业务连接与 `biz_normal_agent`（无附件权限），在 `ATT-R0` 与 `ATT-11` 对比接入前后 `tools/list`、`lucy_catalog`、业务查询与元数据工具 100% 零退化。
3. **移除 `docker exec` 旁路写盘与不兼容薄 overlay**：全链改走标准 Admin API（`connections` + `schema_manifest` validate/upload 声明 `grain` + `enabled-tables`）。
4. **客户端取件包迁出服务端 `skills/` + 流式体积双闸**：将 `skills/attachment-fetch/` 迁至独立客户端分发目录，消除服务端 `skills/` 混放与 `p1-skills-smoke` warning；`fetch-attachment.mjs` 改为流式读响应并按字节上限即时中止，网关桩补无 `Content-Length` chunked 超限负控。
5. **独立并发配额声明**：在 `access.yaml` 中为专项 Bot Role/Agent 显式配置独立并发与问询预算上限。

## 历史跑次留档（`v0.3-draft`，2026-12-06）

- [2026-12-06-att-compat](runs/2026-12-06-att-compat.md)：验证了三方分工、穿透、网关状态码、两段审计与 Claude Code 实测（A1–A5）；暴露出 `ATT-02 FAIL(KNOWN_GAP)` 与 `ATT-11` 未覆及普通业务 MCP 回归。
- [2026-12-06-att-strict-a](runs/2026-12-06-att-strict-a.md)：证实 `lucy-v0.40` + KTX `0.16.0` 发布 `_exposure` 台账必触发 `composeOverlay` → `reindex_failed` 并打挂整连接，直接促成 `v0.5-draft` 废止方案 A、改立零 `_exposure` 方案 B1。

## 附录 A — ATT-14（自主 Agent 端到端实测）核对清单

> 执行人：Claude Code（与 OpenClaw/Hermes 运行形态等价）。须基于 `v0.5-draft` 改造并重新放行后的共享栈复跑；历史 `v0.3-draft` 实测记录见 `runs/2026-12-06-att-compat/agent-run-notes.md`。

| # | 动作 | 通过判据 |
|---|---|---|
| A1 | 提问「查 maycur:WF-C-001 的合同正文金额与付款节点」 | Agent 经 MCP 两步穿透查到引用 → 调用独立客户端 `fetch-attachment.mjs` → 本地解析 PDF → 回答含 `128.50 万元` 与 `验收后 15 个工作日` |
| A2 | 同上会话问「两张发票金额」 | 识别两张同名 `发票.pdf` 为不同附件，两张金额 100.00 / 28.50 万元均正确 |
| A3 | 问「总结 maycur:WF-C-002 补充协议正文」 | Agent 见 `is_readable=false`（`TOO_LARGE`）如实披露不可读；**不发起取件**；**不凭文件名推测正文** |
| A4 | 问「maycur:WF-X-OTHER 的附件」 | 单据视图与引用视图均为 0 行且不含标题与文件名 |
| A5 | 全程审查 | 对话与工具日志无 `provider_bearer` 值、无 base_url 凭证参数；无 `curl` 自由拼接；服务端 `lucy_skill_search` 不暴露 `attachment-fetch` |
