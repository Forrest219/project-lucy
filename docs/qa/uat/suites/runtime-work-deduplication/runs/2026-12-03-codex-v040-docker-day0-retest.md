# 2026-12-03 REQ-0173 Docker 写入快验复验

候选 `61352110` 复用同一 2C/2Gi `target-3m` 种子和 WAL 可写档。**RWD-D0 FAIL**。真实前台宽 Role 预览触发 685 MiB 控制面进程树替换，20 表 Role 到最终保存后返回 HTTP 500。合法纯 MCP 得到预期 1,000。 [候选身份、进程和页面计时](../../control-data-plane-decoupling/runs/2026-12-03-codex-v040-docker-day0-retest.md)

**RWD-07 实际来源提交 FAIL**。来源工具合法预览 HTTP 200，提交 HTTP 403。测试标记实际落盘并有目录代次更新，安全审计记录响应被截断。连接表合法预览一次返回配置写入暂不可用。改前同形态对照、完整恢复与 RWD-08 待证。 [共用 WAL 与安全审计证据](../../control-data-plane-decoupling/runs/2026-12-03-codex-v040-docker-day0-retest.md)

候选 `bd4d4fd3` 核对同一张表的两类身份。合法纯 MCP 得到 1,000，专用配置身份的问数预期拒绝，普通身份调用两项配置工具预期拒绝。连接表合法预览仍返回配置写入暂不可用，来源探针断连，RWD-07 完整提交与恢复待证。经校验夹具的宽 Role 预览仍触发控制面替换，RWD-D0 维持 **FAIL**。 [后续真实复验](../../control-data-plane-decoupling/runs/2026-12-03-codex-v040-docker-verified-fixture.md)
