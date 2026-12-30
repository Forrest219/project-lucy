# REQ-0357 · 2026-12-30 主干独立拆包 Day-0 复验与局部计时

**PASS** · v0.45.1 · S5 · [第三轮全项与双 CLI 验收](2026-12-30-codex-round3.md) · [分组取证](../../../../../reviews/2026-12-30-v0451-r3-discovery.md) · [用例](../cases.md) · [夹具](../fixtures.md)

本跑次在最新 `origin/main`（`2e293b26e`）叠加 PR-1（`REQ-0252` 目录底座 `34cf390e5`）与 PR-2（`REQ-0357` 页内用途分配与指引）的实际代码上执行隔离 Docker `lean`（`2C / 4Gi`）Day-0 复验与改前/候选局部 MCP 计时对照，确认拆分合入主干后 SC-01～06、08～09 关键路径与已合入的 `REQ-0356/0358/0359/0363` 无回归，与[第三轮 SC-01～09 及双 CLI 验收](2026-12-30-codex-round3.md)共同支撑 `REQ-0357` 功能合同收口 **S5**（≠ 发布上线）。

## 环境与夹具

- 环境：本机 Docker Compose（`deploy/compose/docker-compose.sqlite-demo.yml`，专用项目名 `lucy-uat-357`，`cpus=2.0`、`mem_limit=4g`，复用底座镜像 `project-lucy:req0286-s5` 并只读挂载 PR-1 对照与 PR-2 候选 `webui/server` 及 `webui/config/data-qa-instructions.md`）。
- 夹具：合成 255 个可见来源（`s001`～`s255`，其中 `s101`～`s195` 共 95 项无描述）+ 1 个隐藏来源 `hidden_rates`（含 `hidden_only_purpose`）。正控目标位次为 `4`（`s004`）、`243`（`s243`）、`249`（`s249`），另设 51 条含「采购折扣」的干扰来源使同页描述耗尽 8,192 UTF-16 码元；分别执行原序（`s004`=结算台账、`s243`=成本主信息、`s249`=合同调度）与互换序（`s004`=合同调度、`s243`=成本主信息、`s249`=结算台账）。
- 身份：`full_agent`（255 可见来源，无 `hidden_rates`）、`ledger_agent`（仅 `s004`）、`conn_agent`（仅 `connection_list`）。
- 自动化回归：PR-2 候选 `tsc --noEmit` 0 错误；8 组测试文件 **135/135 PASS**（`catalog-purpose-page.test.ts` 6/6、`catalog-directed.test.ts` 11/11、`catalog-serving-view.test.ts` 2/2、`answer-verifiability-instructions.test.ts` 5/5、`req0252-canonical-cutover-step-b.test.ts` 10/10、`req0290-starter-questions.test.ts` 28/28、`mcp-proxy-ux-resilience.test.ts` 36/36、`mcp-proxy-instructions.test.ts` 37/37）。

## 实测结果（改前 PR-1 vs 候选 PR-2）

| 合同 | 判定 | 实测观察 |
|---|---|---|
| SC-01 / SC-08（原序与换序超预算同页） | PASS | 54 项命中成员与顺序完全一致（`orderedNamesSha256=4edcf61b3f835fa522947dcdecd0bbcfc653d3e11a4c019869fefef057a7a8b3`），描述合计均恰为 8,192 UTF-16 码元。**改前 PR-1**：`s004` present，而靠后的 `s243`、`s249` 均 `truncated`（`null`）；**候选 PR-2（原序与换序）**：`s004`、`s243`、`s249` 三类不同已发布用途全部 `present` 完整保留（43 present / 11 truncated，文本 34,874 B），无隐藏来源泄露 |
| SC-02 / SC-03（声明与空参不变） | PASS | `tools/list` 精确声明 `connectionId`、`connection_id`、`cursor`、`limit`、`query`、`scope`（无 `offset`/`keyword`）。空参 255 项在 PR-1 与 PR-2 下逐项一致：41 present、119 truncated、95 missing、8,192 UTF-16 码元、73,888 B。`initialize` 指引已包含 `REQ-0357` 定向检索与已知来源直查规则 |
| SC-04（窄页续读与空集） | PASS | `limit=1` 连续翻页 54 页，`narrowMatchesWide=true`，末页 `has_more=false` 且无 `next_cursor`；检索不存在词返回 0 项且 `has_more=false` |
| SC-05（指定来源直读） | PASS | 新会话不调用目录直接 `data_schema_get(connectionId="sqlite-demo", sourceName="s004")` 返回 200（148.3 ms），完整返回 `s004` 定义与列元数据 |
| SC-06 / SC-09（隔离、在线热撤权与恢复） | PASS | `ledger_agent` 检索仅返 `["s004"]` 零泄露；`conn_agent` 仅声明 `scope=["connections"]`，显式 `scope="sources"` 拒答（`isError=true`）。`full_agent` 签发第 1 页游标后经正式管理接口 `PATCH /api/admin/agents/full_agent` 热收窄至 `role_ledger`（无重启）：旧游标立即被拒（`续页条件已失效`），同会话检索缩至 `["s004"]` 零泄露，`s249` 读定义被拒，`s004` 读定义仍可用；恢复 `role_full` 后 54 项与三类目标全部恢复 `present`，原旧游标仍被拒绝不复活 |

## 局部计时（`mip local`）

同机同 `lucy-uat-357` 栈、同 `full_agent` 身份与 255 来源输入。每场景预热 1 次后连续 5 次采样，工具错误 0，仅作功能局部对照：

| MCP 计时 | 场景 | 改前（PR-1 `34cf390e5`）中位数 | 候选（PR-2 原序）中位数 | 候选（PR-2 换序）中位数 |
|---|---|---:|---:|---:|
| MCP 计时 | 255 来源空参目录 | 11.4 ms | 11.8 ms | 12.1 ms |
| MCP 计时 | 54 命中超预算定向目录（`query="采购折扣"`, `limit=200`） | 10.6 ms | 13.9 ms | 12.0 ms |

## 清理

实测结束后已执行 `docker compose -f deploy/compose/docker-compose.sqlite-demo.yml -p lucy-uat-357 down`（保留具名卷），`docker compose -p lucy-uat-357 ps -a` 确认无残留容器。
