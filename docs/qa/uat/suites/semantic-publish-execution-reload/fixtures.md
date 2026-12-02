# 夹具：语义正式发布后问数面装载

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION 夹具 |
| 文档类型 | Test Report |
| 版本 | v0.4 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |

## 水位

数字只以 [规模基线 §1.3 `target-3m`](../../scale-baseline.md) 为准。本文件不另写一套 Agent 数、角色数或表数。

开跑命令：

- 检查：`npm run uat:scale-baseline:check:target-3m`
- 资源：`docker-compose.customer-stability.yml` 的 2 核 / 2Gi 门禁档。不设 `UAT_T3M_RELAX_RESOURCE`
- 哨兵：`node scripts/uat/stability-sentinel.mjs --mode=gate`

未达检查退出码 0 时，套件记 `BLOCKED`。

## 身份

角色用 `scripts/uat/seed-target-3m.mjs` 已经写入的正式角色，不另建一套小 ACL，不改这些角色的表范围：

| 代号 | 角色 | 授权 | Token |
|---|---|---|---|
| 宽角色 | `wideRoleId` | 能读 `t_00021` | 已绑在该角色上的 Agent。没有则只补发 Token |
| 窄角色 | `smallRoleId` | 不能读 `t_00021`。工具清单里若没有 `lucy_read_source`，不要为了用例加上 | 另一枚 Token |
| 对照角色 | 一个已能对 `t_00001` 做 `lucy_query` 并得到事实行的正式角色 | 能读未改源 | 第三枚 Token。`catalogBoundRoleId` 只有在它实际读得到 `t_00001` 时才用 |

三枚 Token 的 Agent ID 必须不同。选不中对照角色，或补发后仍没有第三枚能读 `t_00001` 的 Token：整套 `BLOCKED`。跑次记录三个 Agent ID 和角色名。不记录 Token 原文。

## 源

- 被改源：`t_00021`。SPX-01 只把新度量写入它的独立源文件 `semantic-layer/<connection>/t_00021.yaml`。度量名用 `uat_spx_headcount`，过滤条件使用该表已有列，不连接客户库。不把这个度量只写进 `_schema/<schema>.yaml`。第二次发布只改这个度量的过滤。
- 反例源：`t_00022`。SPX-07 只在 `semantic-layer/<connection>/_schema/<schema>.yaml` 的该表条目增加度量名 `uat_spx_manifest_only`，并改描述。不创建、不修改该表独立源文件里的 `measures`。
- 未改源：`t_00001`。这两次发布都不写它。
- 发布走现有 `POST /api/semantic-assets/validate` 与 `POST /api/semantic-assets/publish`。跑完把被改源的独立源文件和反例源的 Schema Manifest 收回发布前内容。收不回时记失败，不得留在共享水位里。

## SPX-05 独立源失败缝（强制）

不得用 `kill -9` ktx 或中途 yank overlay 冒充失败。正式路径：在**独立源度量已落盘且即将／正在发布前**写入一次性故障文件（产品合同缝，普通发布从不创建）：

容器内路径：`/data/lucy/.ktx-ui/semantic-settle-fault.json`

```json
{
  "version": 1,
  "mode": "readback_mismatch",
  "sources": ["uat_t3m_scale/t_00021"],
  "consume": true
}
```

- `readback_mismatch`：读回与接受口径不一致 → `semanticExecutionStatus=failed` + 武装 `SEMANTIC_EXECUTION_STALE`；YAML 不回滚。
- `consume: true`（默认）：命中一次后删除，避免污染后续用例。
- 参考脚本（本机 inbox，非仓库契约）：`inbox/spx-uat-20261201/spx-05-arm-and-publish.mjs`。

## 页面

- WebUI：`http://127.0.0.1:${LUCY_DEMO_WEBUI_HOST_PORT:-55176}/publish/workbench` 与 `/publish/history`
- MCP：`http://127.0.0.1:${LUCY_DEMO_PROXY_HOST_PORT:-57881}`

隔离栈如果改了宿主机端口，跑次写实际端口。不写管理员口令。
