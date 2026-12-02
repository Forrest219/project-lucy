# G1-01 取证校准 — 未通过

| 元数据 | 内容 |
|---|---|
| 文档名称 | G1-01 取证校准 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |
| 委托人 | xingchen |
| 基于材料 | 候选 A 运行栈；`inbox/uat-096-g1-2026-12-01/g1-01-matrix.json` |
| 适用范围 | P1-75 `UAT-READ-RES-01` 取证校准，不作为封存或上线结论 |
| 输出位置 | `docs/qa/uat/suites/interactive-read-resilience/runs/2026-12-01-cursor-g1-01-calibration.md` |

| 项 | 内容 |
|---|---|
| 日期 | 2026-12-01（Asia/Shanghai） |
| 环境 | `compose-lucy-1` healthy；WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881`；2 CPU／2 GiB |
| 身份 | `uat_g1_lucy_admin` |
| 候选 | `LUCY_CONTEXT_ADOPTION_INSTRUCTIONS` 未设置。抽查的 initialize 含指引与 Visible Scope，不含 `## Business Context Adoption` 与 `[C1a]` |
| 证据 | `inbox/uat-096-g1-2026-12-01/g1-01-matrix.json` |

## 判定

**未通过。** 正常请求和客户端断开已对上审计。受控慢请求、观测开关和摘要 API 没有做完，不能把 G1-01 记成通过，也不能据此进入 G1-02 完整旅程。

| 类别 | 数量 | 结果 |
|---|---|---|
| 正常 initialize | 3 | HTTP 200，客户端 24／25／26 ms，审计 `ok`，服务端 10／11／12 ms |
| 客户端断开 | 8 次尝试，4 次记成 `client_disconnected` | 达到至少 3 次，请求号与审计对上 |
| 受控慢请求 | 3 | 客户端约 822 ms，服务端仍为 11／12 ms。未形成服务端慢样本 |
| 观测开关 | 四组各 20 个暖态样本 | 产品没有可切换的详细观测开关。四组是同一条始终记 span 的路径，不能当作开关对照 |
| 摘要 API | 1 次探测 | HTTP 401。没有管理会话，80 个样本未跑 |

## 已经对上的阶段

一次正常 initialize 的 span：`admission` 10 ms，`instructions_build` 9 ms（`decision=full`，`skill_verify_checks=147`），`upstream_handshake` 4 ms，`catalog_resolve` 1 ms，`skills_load` 4 ms（`acl_filter` 约 0.16 ms），`response_serialize` 0 ms。

一次独立 `lucy_catalog` 的 span：`admission`、`acl`、`local_handler`、`response_serialize`。它没有名为目录解析的阶段。

没有独立的快照核验阶段，也没有排队阶段。这两项记为未知。`instructions_build` 上的 `skill_verify_*` 只说明做了 Skill 校验计数，不把它算作快照核验。

断开样本在 `admission` 与 `instructions_build` 上为 `error`，`catalog_resolve` 仍为 `ok`。

## 未完成的原因

- 请求体延迟 800 ms 只拉长客户端耗时。服务端 `duration_ms` 从收齐请求体后才计，所以三次“慢请求”的服务端耗时与正常请求相同。当前镜像没有 initialize 的受控扣留入口。
- span 随审计行写入，没有运行时的关／开开关。关、开、开、关因此无法真正交替。四组 initialize 客户端 P95 为 37／25／62／21 ms，`lucy_catalog` 为 22／21／25／17 ms。第 3 组相对第 1 组增加 25 ms，绝对增加未超过 50 ms；这只是同一路径的波动，不是开关结论。
- 摘要 API `GET /api/admin/agents?view=roster&projection=summary&range=30d` 返回 401。Agent token 不能代替管理会话。

## 不可主张

- 不等于 G1-01 通过，也不等于 G1 封存
- 不等于 G1-02 完整旅程、G2 或 P1-77 正式题可以开始
- 不等于功能合同收口或可上线
