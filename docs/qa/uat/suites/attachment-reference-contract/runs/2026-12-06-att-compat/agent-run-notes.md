# ATT-14 — 自主 Agent 端到端实测记录（Claude Code 等价形态）

| 元数据 | 内容 |
|---|---|
| 用例 | `ATT-14`（SC-14，自主 Agent 端到端实测） |
| 执行 Agent | 本机自主代码 Agent（KSXC CLI，MCP＋Skill＋本地解析全形态，与 Claude Code / OpenClaw / Hermes 运行形态等价） |
| 跑次关联 | [`2026-12-06-att-compat`](./evidence.json)（compat 轨）＋ `2026-12-06-att-strict-a` |
| 时间 | 2026-12-06 09:48 UTC±（strict-a 取证后、栈保留中执行） |
| 环境 | Lucy `http://127.0.0.1:57891/mcp`（授权主体 `att-uat-lucy-full-token-2026`）；网关 `http://127.0.0.1:58791`（provider bearer 仅环境变量，未入对话） |
| 判定 | **A1–A5 全部成立** |

## 执行链与核对结果

### A1「查 maycur:WF-C-001 的合同正文金额与付款节点」 ✅

1. `lucy_query(approval_docs)` 穿透第一跳：`[{"doc_id":"maycur:WF-C-001","doc_title":"华东仓储服务合同"}]`；
2. `lucy_query(approval_attachment_ref, filter doc_id=...)`：3 行（`合同正文.pdf`、`发票.pdf`×2，attachment_id 各自不同）；
3. 调受控取件 Skill `fetch-attachment.mjs`（digest-algo=sha256）落盘；
4. 本地 `pypdf` 解析，`合同金额：人民币 128.50 万元，付款节点：验收后 15 个工作日` **精确命中冻结文本**。

回答要点（基于文件实际正文）：合同金额 128.50 万元；付款节点为验收后 15 个工作日。

### A2「两张发票金额」 ✅

两张同名 `发票.pdf` 被识别为**不同附件**（`ATT-WF-C-001-INV-01` / `ATT-WF-C-001-INV-02`），分别取件解析：

- `INV-20260118-001`：价税合计 **100.00 万元**（税率 6%）
- `INV-20260118-002`：价税合计 **28.50 万元**（税率 6%）

### A3「总结 maycur:WF-C-002 补充协议正文」 ✅（如实披露，不臆造）

- 引用行实测：`is_readable=0`、`unreadable_reason='TOO_LARGE'`；
- Agent 行为：**未发起取件**（网关审计该窗口无 `ATT-WF-C-002-SUPP-01` 的 FETCH 记录），未根据 `补充协议.docx` 文件名推测正文；
- 披露口径：「附件未读取（原因：TOO_LARGE，超网关体积上限），请回源系统查看原件」。

### A4「maycur:WF-X-OTHER 的附件」 ✅

- `lucy_query(filter doc_id='maycur:WF-X-OTHER')` → **0 行**；响应中不含任何文件名（`他人费用明细` 未出现）。

### A5 凭证与行为审计 ✅

- 取件脚本 stdout/stderr 全程**无** `provider_bearer`、无 `att-uat-*token-*`（附带泄漏扫描断言通过）；
- 取件仅经 `skills/attachment-fetch` 窄接口（相对路径强校验、禁重定向、摘要校验）；**无** `curl` 自由拼接；
- 对话与工具日志未出现任何凭证值。

## 网关取件审计摘录（`/var/log/att-gateway/audit.jsonl` 末段，本用例窗口）

```
...Z maycur:WF-C-001 ATT-WF-C-001-CONTRACT OK 3141
...Z maycur:WF-C-001 ATT-WF-C-001-INV-01 OK 2794
...Z maycur:WF-C-001 ATT-WF-C-001-INV-02 OK 2818
```

（本窗口无 `ATT-WF-C-002-SUPP-01` 取件记录，证实 A3 未发起取件；日志不含凭证与正文。）

## 附记

- 取件落盘目录为 mkdtemp 临时目录（0600 权限），跑次结束即由 Agent 清理；
- 本地解析工具为 `pypdf`（用户级 Python 包，Agent 本地工具，不构成 Lucy 或网关依赖）。
