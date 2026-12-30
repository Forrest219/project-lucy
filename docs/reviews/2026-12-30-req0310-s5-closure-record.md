# REQ-0310 运行时稳定性 S5 功能合同收口记录

| 字段 | 值 |
|---|---|
| 收口日期 | 2026-12-30（Asia/Shanghai） |
| 总账 ID | [REQ-0310](../backlog/entries/REQ-0310-runtime-stability.md)（关联 `LUCY-043`） |
| 收口阶段 | `S5｜功能合同已收口（≠ 可上线）` |
| 候选提交 | `947cc889bb7664d61ae0bc5108fd61e17fc89b5d`（基于 `main` `87e05cf38` 含 PR #322 `6141cdb0b`，追加 KTX `.git/config.lock` 只读探测退避重试修复） |
| 候选镜像 | `project-lucy:req0310-s5-947cc889b`（`sha256:8ca03e4d1bae468fe529fa87fdaa037193664ad46b96c24a3aa3df64eda223aa`，`linux/arm64`，`gitDirty=false`） |
| 依据与授权 | 2026-12-30 委托人批准 S5 与发布取证拆解并批准推进至 S5；[PR #322 专项复核](2026-12-30-req0310-502-503-fix-review.md)；[S5 UAT 报告](../qa/uat/suites/req0310-runtime-stability/runs/2026-12-30-req0310-s5-arm64/report.md) |

## 收口判定要点

1. **PR #322 专项修复与 `finalr` 遗留问题全部闭环**：
   - 共享审计 WAL 异步让出、受管零变更原地复核、切换期 `DELETE /mcp` 排队、监管按代结算与 KTX 0.16.0 构建期补丁已随 PR #322 合入主干并通过独立复核。
   - `finalr` 遗留的 2 笔 `ok=false` 已定位为 `@kaelio/ktx@0.16.0` `GitService.initialize()` 并发写 `.git/config.lock` 竞争；在 Lucy 适配层 `webui/server/ktx.ts` 加入精准退避重试后，4 GiB 隔离栈 30 轮并发探测 **90/90 PASS（0 错误）**。
2. **同一干净候选镜像完成日间全项 UAT**：
   - 3,438 源 Linux 批量落盘 + 8 轮 Q8 回归 **PASS**（64/64 问数、32/32 管理、118/118 周期、0 停顿 / 0 换代 / 0 OOM，容器峰值 2.14 GiB / 4 GiB）。
   - RS-15 零变更重建 2 轮 + 3 条 SSE 零提前断流 + 切换期 `DELETE /mcp` 2/2 返回 200。
   - RS-05/06/07 真实 `SIGKILL` 强杀恢复 2 轮样本：3.239s / 2.669s（中位 2.67s ≤ 15s，最大 3.24s ≤ 30s），诊断包接口 HTTP 200。
   - RS-12 目录四档实验（200 / 2,000 / 3,400 / 5,000 源）全通过。
   - RS-10 真实前台 Chrome（`1440×900`）3 核心页分列计时通过（`/overview` 1018.0/22.0 ms、`/publish/history` 950.5/11.7 ms、`/connections` 1600.5/8.1 ms，0 `pageerror`、0 写请求）。
   - 10 轮局部性能对照（`mip local`）通过（合法 10/10 p50=9.2 ms；越权 10/10 REJECTED p50=16.4 ms），关联 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)。
3. **发布边界清晰分离**：
   - `RS-16` 连续 8 小时夜间观察与正式发布档 `UAT-MIP` 按委托人批准归属 `v0.45.1` 整版发布取证，不阻断本条 S5，亦不免除整版发布前核验。
