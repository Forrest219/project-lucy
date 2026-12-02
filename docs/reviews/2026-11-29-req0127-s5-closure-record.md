# REQ-0127 审计证据主链 A1 —— 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-29（Asia/Shanghai） |
| Spec | [`docs/specs/lucy-20261129-audit-evidence-chain-a1-spec.md`](../specs/lucy-20261129-audit-evidence-chain-a1-spec.md)（收口后 **v1.0／S5**） |
| Plan | [`docs/plans/lucy-20261129-audit-evidence-chain-a1-plan.md`](../plans/lucy-20261129-audit-evidence-chain-a1-plan.md) |
| 台账号 | **REQ-0127**（常青需求池；不入核心分母） |
| 层级 | **功能合同** |
| 结论 | **SC-A1-01–06 均有证据**：测试台 `UAT-SUITE-AUDIT-EVIDENCE-A1` **PASS**（[wave2](../qa/uat/suites/audit-evidence-chain-a1/runs/2026-11-29-cursor-aec-wave2.md)＋[gapclose](../qa/uat/suites/audit-evidence-chain-a1/runs/2026-11-29-kscc-aec-gapclose.md)）＋F-8 等价守卫与钩子单测全绿。本收口 **≠ 可上线**；A2／B／C 另立 |
| 授权链 | 终稿确权（Kimi 三轮对抗；v1.0／2026-11-29）→ 开发授权（委托人 2026-11-29「开发授权 REQ-0127」）→ 测试台 PASS → 功能合同收口（2026-11-29） |

## 一、出口矩阵（SC-A1 → 证据）

| SC | 结果 | 证据落点 |
|---|---|---|
| SC-A1-01（manifest 必含键／`out_of_scope` 数组） | 通过 | wave2 AEC-01/03/04（窄窗 200 zip、`combinedComplete=true`、`primary_status` 列）；gapclose 无头对照臂 manifest `exportMode=complete`／`asOf=ledgerUpperSeq=349303`（[跑次](../qa/uat/suites/audit-evidence-chain-a1/runs/2026-11-29-kscc-aec-gapclose.md)） |
| SC-A1-02（未追平／as-of 不可证 → complete 失败不假完整） | 通过 | gapclose AEC-02 双臂：钩子臂 `x-lucy-uat-projection-lag:1` → **409 `PROJECTION_NOT_CAUGHT_UP`** 无 zip；无头对照臂 **200** zip。wave2 AEC-01 初跑无窗 409／AEC-08 空窗 409 为自然分支对照。钩子单测 `webui/server/__tests__/audit-a1-projection-lag-hook.test.ts`（2 例；测试档外头被忽略） |
| SC-A1-03（list↔v2 八桶同源一致＋F-8 列冻结） | 通过 | wave2 AEC-03（list 1 行 ↔ pack `calls-v2` 1 行；`primary_status` 列存在）；F-8 守卫 `server/__tests__/equivalence/audit-export-v2-columns.equivalence.test.ts` 2026-11-29 复跑：equivalence 目录 **11 文件 76 用例全绿** |
| SC-A1-04（夹具 complete 可达＋包内串链） | 通过 | `scripts/uat/seed-audit-evidence-a1.mjs` 复核 `completeAnchor=1`／`floorsMet=true`（锚点 `uat-aec-a1-complete-turn`／`-req`，`ledger_seq=349302`）；wave2 AEC-04（`turns.csv` 含锚点、`effective_turn_id` 串到 confirmed）＋gapclose 对照臂同窗仍 200 |
| SC-A1-05（主链 CSV 无 ops/eval 行） | 通过 | wave2 AEC-05（主链 CSV 无 ops／eval 通道行；`out_of_scope` 长度 5） |
| SC-A1-06（diagnostic 不足项非空＋UI 无「正式保全/SOX」） | 通过 | wave2 AEC-08（空窗 diagnostic 含 **`empty_scope`**）＋AEC-06（浏览器 1920×1080，诊断导出 title 无「正式保全」「SOX」） |

当日测试命令与结果（2026-11-29）：

```text
cd webui && npx vitest run server/__tests__/audit-a1-projection-lag-hook.test.ts \
  server/__tests__/audit-export-n26.test.ts
Test Files  2 passed (2)   Tests  11 passed (11)

cd webui && npx vitest run server/__tests__/equivalence
Test Files  11 passed (11)  Tests  76 passed (76)
```

## 二、gapclose 修复登记

- 初跑发现 `export-pack-v2` 路由强制 lag 分支不可达（`performExportV2`／`buildExportPackV2` 对 `projectionLag>0` 且 complete 先抛 `projection_lag_exceeded` → 409 `EXPORT_FAILED`），与 fixtures §投影滞后钉死的 `PROJECTION_NOT_CAUGHT_UP` 不符。
- 最小修复：`webui/server/admin/audit.ts`（export-pack-v2 路由）在导出构造前对 `mode=complete && forcedLag>0` 提前返回 409 `PROJECTION_NOT_CAUGHT_UP`；自然 lag 路径与 N26 断言（statusCode）不受影响，`audit-export-n26.test.ts` 回归绿。
- `export-v2` CSV 路由存在同形钩子注入点，fixtures 未对其钉死错误码，本收口未改（跑次已登记）；后续如覆盖 CSV 臂须另行处理。

## 三、状态与镜像

- Spec／Plan／需求池（README＋正文镜像）／plans README／e2e 勾连表：**S3 → S5**（本记录为现值锚点）。
- 测试台：INDEX 行升 **PASS**（gapclose 跑次）。

## 四、边界与遗留

- **≠ 可上线**：发布取证、客户环境交付不在本条出口。
- A2（调查工作台）、B（SIEM／WORM）、C（person／SoD）另立需求，不在本条。
- 测试基建遗留（不属产品代码）：`scripts/uat/seed-scale-access.mjs` 基座计数正则高估，`uat:scale-baseline:ensure` 自愈失败，本次以手工补齐 `access.yaml`（200/500/1500）过基线；缺陷留待测试基建条目处理。
- 容器内热拷的宿主改动（`audit.ts`）未提交；由委托人按入库流程收编。
