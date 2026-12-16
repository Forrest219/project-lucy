# 最低充分夹具

功能组按 [lean](../../scale-baseline.md) 复用已有本机 Docker named volume，隔离配置和测试数据。显式指定项目名，使用 `docker compose -f deploy/compose/<file>.yml -p <project> up -d`，一次性任务用同前缀 `run --rm`，结束恢复配置并用同前缀 `down` 保留卷。无需百万审计、万表重灌或持续并发。独立专项遵循自己的夹具合同。

| 对象 | 最小准备与隔离 |
|---|---|
| 事实与权限 | 1 个连接、3–5 张小表、2 个角色各绑定 1 个 Agent。预选一张仅授权方可读的表及固定聚合，用独立 SQL 保存预期值。另保留受限方可读表作合法对照 |
| 指标 | 1–3 个已认证指标，含受限对象。分别固定开关开启、关闭、无认证指标快照，每次切换后新建会话 |
| Help | 与 `REQ-0261` §2.1.1 统一的 6 态受控读取：`missing`（文件缺失）、`valid_empty`（有效无覆盖值）、`valid_override`（自定义标题）、`corrupted`（格式损坏）、`unreadable`（权限/路径不可读，单测＋受控权限夹具）、`recovered_after_refresh`（修复刷新恢复）。覆盖三条独立分支：① `valid_override → corrupted → recovered_after_refresh（恢复为 valid_override）`；② `valid_override → unreadable → recovered_after_refresh（恢复为 valid_empty）`；③ `valid_override → missing → valid_empty`，证明两种故障均不沿用上一自定义品牌且分别修复后零陈旧缓存。匿名与登录使用独立上下文 |
| 接入包 | 隔离 HOME 和宿主配置副本，准备原目录、中性目录、含哨兵文件的非所属目录。保留已有 profile、无关登记和文件摘要。准备可信外部摘要、篡改副本与错误 packageKind，不碰真实宿主配置 |
