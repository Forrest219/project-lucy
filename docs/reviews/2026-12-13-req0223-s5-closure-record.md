# REQ-0223 数据问答回归门 S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档类型 | S5 收口记录（工程门禁出口） |
| 稳定 ID | REQ-0223 |
| 日期 | 2026-12-13 |
| 结论 | **S5｜工程门禁已出口**。直连臂零退化、真实 ksxc agent 臂 24/24 PASS；ksxc 适配器身份/审批缺陷已修复并回归。 |
| 边界 | 本条是回归门禁，不是产品 UAT；不主张产品可上线，不替代任何产品需求的测试台套件。 |

## 1. 收口依据

| 证据 | 位置 | 结果 |
|---|---|---|
| 直连臂（zh-retrieval-superstore） | [direct-zh-report.md](evidence/2026-12-13-req0223-s5/direct-zh-report.md) | 2026-12-12T16-33-13，隔离 demo `d5bdcb37`，**未发现相对基线的退化**；agent 用例 0 次（当时 BLOCKED） |
| 真实 ksxc agent 臂（Z1–Z8） | [zh-agent-only-report.md](evidence/2026-12-13-req0223-s5/zh-agent-only-report.md) · [transcripts](evidence/2026-12-13-req0223-s5/zh-agent-only-transcripts.jsonl) | 2026-12-12T16-55-22，候选 `uat-0259`（`38545b73`），每题 3 次，**24/24 PASS，无退化** |
| 适配器与解析回归 | [unit-tests.log](evidence/2026-12-13-req0223-s5/unit-tests.log) | ksxc/kscc 适配器契约与 kscc stream-json 步骤解析全绿（12 项） |
| 真实 kscc 宿主（旁证） | [kscc-host-report.md](evidence/2026-12-13-req0223-s5/kscc-host-report.md) · [transcript](evidence/2026-12-13-req0223-s5/kscc-host-transcript.jsonl) | 真实 Claude Code 1.3.8 能消费中文失败反馈与追踪编号；该跑次的模型口径遗漏单列为宿主/模型 Finding，不计产品回归 |

## 2. 缺陷与修复

**现象（修复前）**：ksxc 1.10.1 经 CLI 转发的 MCP 请求看起来“丢失身份”：同 token 直连可见目录，经 ksxc 空目录。

**根因**：不是 Bearer 未转发。适配器同时存在两处工具链缺陷：

1. 未传 `--ignore-user-config`，ksxc 仍叠加操作者全局 MCP 配置，运行可能连到另一套 Lucy 实例（不同身份／空目录）。
2. 非交互 `exec` 未放行 MCP 工具审批，`tools/call` 被取消；宿主拿不到工具结果，表现为“空目录/疑似编造”。

**修复**：`scripts/e2e/adapters/ksxc.mjs` 显式传 `--ignore-user-config`、以 `-c` 绑定本次 MCP URL 与 `bearer_token_env_var`，并使用 `--dangerously-bypass-approvals-and-sandbox` 让只读 MCP 工具在非交互跑次中真实执行。Token 仍只走环境变量，不进入 argv 或生成文件。

**回归**：`scripts/e2e/__tests__/adapter-kscc-ksxc.test.mjs` 覆盖隔离开关、URL 绑定与 secret 不出现在 argv；`scripts/e2e/__tests__/qa-regression.test.mjs` 新增 kscc `tool_use/tool_result` 成对解析，避免真实调用被算成 0 次。

## 3. S5 判定与保留项

- 直连臂：零退化（2026-12-12T16-33-13）。
- agent 臂：ksxc 真实客户端 24/24 PASS（2026-12-12T16-55-22），每题 3 次。
- 适配器修复与单测：全绿。
- 两臂证据来自不同隔离栈（直连＝lab `d5bdcb37`，agent＝UAT `uat-0259`/`38545b73`）。本条按工程门禁出口收口；**未主张**同一栈单次全量跑次。下次发版前建议用同一候选补跑一次 `--profile zh-retrieval-superstore` 全量，作为发布取证，不阻塞本条 S5。
- doris-hive-partition 仍受 REQ-0217 外部夹具未就绪影响；该 profile 不在本次 S5 证据内，保留 BLOCKED。
- kscc 宿主跑次出现“成功查询未带 active_rows”的模型口径遗漏；已作为宿主/模型 Finding 记录，不是产品回归，也不改变 agent 臂 ksxc 的 24/24 PASS。

## 4. 复跑命令

```bash
# 直连臂（已归档）
node scripts/e2e/qa-regression/run.mjs \
  --profile zh-retrieval-superstore \
  --mcp-url http://127.0.0.1:59881/mcp \
  --tokens-file <0600 token file>

# agent 臂（已归档；ksxc 1.10.1）
node scripts/e2e/qa-regression/run.mjs \
  --profile /tmp/zh-agent-only.json \
  --repeats 3 \
  --adapter ksxc \
  --mcp-url http://127.0.0.1:58881/mcp \
  --tokens-file <0600 token file>
```
