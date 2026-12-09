# UAT-SUITE-PUBLISH-AUTHORITY-OBSERVABILITY — 发布权威可观测与恢复

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-PUBLISH-AUTHORITY-OBSERVABILITY` |
| 总账 | **REQ-0225** |
| 合同版本 | Spec／Plan v1.0（S5｜功能合同已收口） |
| 关联 | [Spec](../../../../specs/lucy-20261209-publish-authority-observability-and-recovery-spec.md) · [Plan](../../../../plans/lucy-20261209-publish-authority-observability-and-recovery-plan.md) · [正文](../../../../backlog/entries/REQ-0225-publish-authority-observability-and-recovery.md) · [交叉验证](../../../../reviews/2026-12-09-hive-partition-detail-field-investigation.md) |
| 环境 | 本机 Docker demo（lean 可跑 Day-0）；真实 HTTP API；纯 MCP 明细臂（PAO-07）；无浏览器必做臂 |
| 验收面 | `suite-faces.json`：`faces=[api,mcp]`、`tier=strict` |
| 结果 | **PASS**（S5｜[2026-12-09-cursor-pao-remeasure](runs/2026-12-09-cursor-pao-remeasure/report.md)；原 Day-0 [FAIL 底账](runs/2026-12-09-cursor-pao-day0/report.md)；[收口](../../../../reviews/2026-12-09-req0225-s5-closure-record.md)。≠ 可上线） |

## 夹具与执行前置

| 代号 | 定义 | 缺失时 |
|---|---|---|
| D | 候选 Docker 镜像含 REQ-0225 修复（记录镜像 ID、`gitSha`、dirty 标记、WebUI／MCP 地址） | 整套 BLOCKED |
| A | 管理员会话可调 `GET /api/semantic-assets/publish-authority` 与手动重建索引／同步索引 API | API 臂 BLOCKED |
| M | 已授权纯 MCP 问数身份，可见至少一张无度量明细可问来源 | PAO-07 BLOCKED |
| B | 可构造 >100 条不推进基线的发布记录（Manifest 上传或等价 `recordManualReindex`／受控追加） | PAO-01 BLOCKED |

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| PAO-R0 | 前置 | 记录镜像 ID、`gitSha`、KTX 版本、WebUI／MCP 地址；Docker healthy 且 health 数据真实 ready |
| PAO-01 | SC-01 | 同步索引使权威 `proven` 后，追加 >100 条不推进基线的记录；再 GET 权威仍 `proven`，不得 `release_missing` |
| PAO-02 | SC-02 | 无基线（或受控清空）时 GET 返回 `unavailable`＋`reason`＋`action=run_sync_index`＋hint 含「同步索引」；连续两次 GET 不创建基线 |
| PAO-03 | SC-03 | 成功同步索引后 GET `state=proven` 且 `generation` 为数值 |
| PAO-04 | SC-04 | 手动重建索引成功且准入对齐后，对应发布记录 `activationStatus=confirmed` |
| PAO-05 | SC-05 | grain-only／无度量描述变化路径下手动重建索引后，权威为 `proven`（执行层确认写齐） |
| PAO-06 | SC-06 | 基线 digest 指向缺失快照时，影响范围核对原因含「历史快照已缺失」与「全量重建索引」，`blocking=true`；不得出现「表语义文件无法解析」。真解析失败臂仍用原解析失败文案（可用单测出口记入跑次） |
| PAO-07 | SC-07 | 权威未证明时无度量明细仍 fail-closed；权威 `proven` 后同一来源合法明细主路径成交（纯 MCP） |
| PAO-08 | SC-08 | 定向 vitest（retention／authority-status／reindex P6／P8／impact P7）全绿；API 文档已登记该 GET |

## 执行顺序（Day-0 优先）

1. PAO-R0 → PAO-08（单测门禁）→ PAO-02／PAO-03 → PAO-01 → PAO-04／PAO-05 → PAO-07。
2. PAO-06 可以单测出口为主，Docker 有条件时补一条受控缺失快照臂。
3. 启动横幅／浏览器臂不在本套件必做；出现即记为范围外，不得写成 PASS 证据。

## 判定纪律

- 单测全绿 ≠ 套件 PASS；必须有 Docker／API（及 PAO-07 MCP）跑次落盘。
- 任一必做 FAIL／BLOCKED 保留，整套不得 PASS／PASS WITH GAP。
- 不得把 REQ-0212 Agent 文案或 REQ-0228 读面投影算进本套件通过条件。

## 跑次

- [2026-12-09-cursor-pao-remeasure](runs/2026-12-09-cursor-pao-remeasure/report.md) — **PASS**（收口依据）
- [2026-12-09-cursor-pao-day0](runs/2026-12-09-cursor-pao-day0/report.md) — **FAIL**（证据不足底账；已由 remasure 替代）
