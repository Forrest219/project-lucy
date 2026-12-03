# 2026-12-03 REQ-0172 Docker 宽角色快验复验

候选 `61352110` 在原种子克隆的 2C/2Gi WAL 可写档复验。WRC-R0 达标，宽 Role 2,800 张表有 200 张范围表和 500 个引用 Agent。

**WRC-01 FAIL**。真实前台打开至勾选可用 3,282 ms。两笔预览进入控制面，进程树达到 685 MiB 后被单独替换，未完成最终保存与运行态确认。独立纯 MCP 得到预期 1,000。严格路径的真实规模保存、后续并压及 B-2 不可变代次仍待取证。 [候选身份和底层观察](../../control-data-plane-decoupling/runs/2026-12-03-codex-v040-docker-day0-retest.md)

候选 `bd4d4fd3` 在修正无效角色引用后的规模卷再次验证。宽 Role 预览触发 663 MiB 控制面替换，WRC-01 仍为 **FAIL**。同卷的 20 表 Role 已完成前台保存、持久范围复核和同窗合法问数。 [经校验夹具及前台计时](../../control-data-plane-decoupling/runs/2026-12-03-codex-v040-docker-verified-fixture.md)
