# 审计重建恢复与写入线程交接 · 2026-12-15

| 字段 | 记录 |
|---|---|
| 套件 | [UAT-SUITE-INFERRED-REBUILD-RECOVERY](../suite.md) · REQ-030-066 · Codex |
| 源码 | `0b29a92092e93772ca7b41fa44aa7c5d974051b5`，主干修复提交。写入模块 Git blob 为 `ab5c8c7f0086d688f27ff125a3149b808c5ed8d3`。维护线需独立复验。 |
| 环境 | 本机 Docker arm64，Node 22.23.5，lean，依赖镜像 ID `sha256:39070b7c321e09aea33765805aa2fe1425db92b50c03ddac67a74d13c1132519`。通过 Git archive 只读挂载该提交的 webui/server、shared、package.json、tsconfig.json 和 VERSION。源码身份以挂载提交为准。 |
| 方式 | 无网络的独立 Compose 项目 `lucy-req0275-irr`，逐项 run --rm，子进程共用同一挂载的临时 SQLite 库，结束后 down。仅验审计后端，无页面、线上请求或制品发布。 |
| 结论 | **PASS**，R0、01–04、06 通过。05 可选客户额度慢盘未执行。不可据此判定整版产品门禁。 |

## 复现和核对

1. 修复前退出与下一次接单重叠时，两线各 5/5 失败。串行关闭各 5/5 成功。新增可控事件顺序的 3 项单测在旧实现上 2 项失败，覆盖旧实例关闭及错误后延迟退出。修复后 3 项均通过。另含异常退出、新任务复用及旧任务结算。与重建水位、恢复、配置回执、审计测试合计 47/47。
2. 首次容器准备漏挂 webui/shared，模块加载失败，未计入验收。补齐后用三个独立目录执行。R0 读取架构和源码标识，使用真实数据库、子进程和只读计数。构造带不同会话 ID 的合法 lucy_query 日志，每条预期恰好一个问询。中断前不改动完成状态。
3. 01／03 在真实重建第一次 write_slice 提交后终止子进程，100 条留下 2 条。最新日志比已写问询的更新时间早逾 15 分钟。新进程调用 createInferredTurnMaintainer().catchUp()，断言仅调度目标用户并补全 100 条。
4. 02 在 6,000 条场景由父进程检测 write_slice 后向重建子进程发送 SIGKILL，确认退出信号与残留状态。新进程同库补全 6,000 条。两个场景均核对唯一关联、无悬空记录、完整水位。04 再起进程，无新日志时调度列表为空，完成时间、水位和计数不变。
5. 06 使用 writeLog 写入、rebuildInferredTurns 重建并 closeAuditDb，立即重开追加一条，真实维护器补齐两条唯一关联。再用真实线程连续 15 轮关闭与下一批写入重叠，逐轮等待两端完成并验证后续接单。没有断言放宽或同一失败任务自动重试。

## 实测快照

每组按中断、恢复排序。overlap 为交接后的最终快照。时间为 UTC。

```json
{
  "overlap": [
    {
      "raw": 2,
      "turns": 2,
      "links": 2,
      "unique": 2,
      "invalid": 0,
      "latest": "2026-12-15T11:42:25.139Z",
      "turnUpdated": "2026-12-15T12:37:25.261Z",
      "status": "complete",
      "watermark": "2",
      "updated_at": "2026-12-15T12:37:25.262Z"
    }
  ],
  "small": [
    {
      "raw": 100,
      "turns": 2,
      "links": 2,
      "unique": 2,
      "invalid": 0,
      "latest": "2026-12-15T11:37:29.402Z",
      "turnUpdated": "2026-12-15T12:37:29.476Z",
      "status": "in_progress",
      "watermark": "100",
      "updated_at": "2026-12-15T12:37:29.465Z"
    },
    {
      "raw": 100,
      "turns": 100,
      "links": 100,
      "unique": 100,
      "invalid": 0,
      "latest": "2026-12-15T11:37:29.402Z",
      "turnUpdated": "2026-12-15T12:37:29.811Z",
      "status": "complete",
      "watermark": "100",
      "updated_at": "2026-12-15T12:37:29.813Z"
    }
  ],
  "kill": [
    {
      "raw": 6000,
      "turns": 2,
      "links": 2,
      "unique": 2,
      "invalid": 0,
      "latest": "2026-12-15T11:37:38.924Z",
      "turnUpdated": "2026-12-15T12:37:33.824Z",
      "status": "in_progress",
      "watermark": "6000",
      "updated_at": "2026-12-15T12:37:33.162Z"
    },
    {
      "raw": 6000,
      "turns": 6000,
      "links": 6000,
      "unique": 6000,
      "invalid": 0,
      "latest": "2026-12-15T11:37:38.924Z",
      "turnUpdated": "2026-12-15T12:37:35.243Z",
      "status": "complete",
      "watermark": "6000",
      "updated_at": "2026-12-15T12:37:35.244Z"
    }
  ]
}
```

## 0.42 维护线独立复验 · 2026-12-15

移植候选 `2f0b7568642d7e6c3c786bd09bee893e6cfe7ce4`，基于 v0.42.3，未改版本或标签。使用该提交 git archive 导出的 server、shared、package.json、tsconfig.json 和 VERSION。在相同依赖镜像的独立离线 Compose 容器中重跑，结束后 down。两组关联单测初跑 125/129，缺少根目录 ktx.yaml 致 4 个就绪证据用例失败。按 Lucy CI 用 ktx.yaml.example 初始化后全量复跑 129/129，类型检查通过。

#88 的三个提交按原序带来源移植为 `392afe07`、`cb98b0b3` 和 `6d1dfcb9`。移植前后补丁一致。按上文相同步骤在 `lucy-req0275-irr-rel` 新库验证，IRR-R0、01–04、06 通过，05 未执行。

| 场景 | 中断时关联数 | 恢复后的唯一关联 | 无效关联 | 复启结果 |
|---|---|---|---|---|
| 停在首个写入切片 | 2/100 | 100/100 | 0 | 水位 100，未重复调度 |
| 强制终止子进程 | 2/6000 | 6000/6000 | 0 | 水位 6000，未重复调度 |
| 关闭后重开 | 无 | 2/2 | 0 | 水位 2，另 15 轮交接均完成 |
