# REQ-030-098 P0 工程证据归档（2026-12-08）

本目录为 committed 侧工件，供 [INDEX](../../../../INDEX.md#默认使用业务上下文) 与跑次引用；原始生成过程见同目录说明。

| 文件／目录 | 内容 | 来源 |
|---|---|---|
| `sc08/` | SC-08 六分支 `initialize` 注入快照（full-dynamic／basic-* 五分支）＋注入单测 log＋快照生成 log | P0-2；`mcp-proxy-instructions.test.ts` 等四文件 67/67 pass |
| `b2/` | B2 判定器 `calibrate` 28/28 回执＋单测 27/27 log | P0-3 |
| `p07-switch-default-ruling.md` | A/B 开关默认裁定回执（2026-12-08 委托人裁定「默认开启」；unset＝B，`0`/`false`＝A） | P0-7；代码 `adaac083` |
| `p07-switch-default-tests.log` | 开关默认翻转后的契约单测 33/33 log | P0-7 |
| `receipts-kscc-replay.json` | 2026-11-23 kscc 轨迹离线回放回执（02–04 FAIL／02E–04E PASS 方向性核对） | P0-4a；提交 `a74d0d51` |
| `expected-06.json` | 06 五子场景判定期望（06a–06e；fixture 侧） | G-C；seed nonce `412bb34e` |
| `incident-gate-overlay-blocked.md` | G-C 语义发布门阻塞事故（已解决：grain/measure 声明规则、恢复日志、05 角色顺序、force-recreate 行为） | G-C |

**口径**：B2／SC-08 回执生成于 `lucy-v0.40` 解耦修订后；sc08 快照与单测对应 `mcp-proxy` 注入六分支。`inbox/` 原件为易失副本，以本目录为准。
