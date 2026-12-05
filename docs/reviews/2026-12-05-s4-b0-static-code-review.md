# S4-B0 静态 Code Review（T1／T2／T5a）

| 元数据 | 内容 |
|---|---|
| 文档名称 | S4-B0 静态 Code Review（T1／T2／T5a） |
| 文档类型 | Review |
| 版本 | v1.1 |
| 撰写日期 | 2026-12-05 |
| 撰写人 | Codex |
| 委托人 | xingchen |
| 基于材料 | T1/T2/T5a 当前未提交 diff；[执行 Plan v0.5](../plans/lucy-20261205-s3-to-s4-execution-task-plan.md)；定向测试与 lint 输出 |
| 适用范围 | S4-B0 静态 code review 出口判定；不含实跑／浏览器取证 |
| 输出位置 | `docs/reviews/2026-12-05-s4-b0-static-code-review.md` |

## 结论

**CR-PASS**。未发现阻塞项；可按执行 Plan v0.5 的裁决进入 S4 静态收口。实跑／浏览器证据后置，不构成本次 S4 阻塞，也不得写成 UAT PASS。所有遗留警告转记为后续跟进项，不作为本批出口阻塞。

## 逐项核验

| Task | 结论 | 关键证据 |
|---|---|---|
| T1 台账快车 | CR-PASS | 五条 Spec／Plan／backlog／plans README／e2e-ledger 同码 S4；`0162` 保持 `UAT NOT RUN`；`REQ-0175–0179` 补主行保持 `S1／NOT RUN` |
| T2 0171 主轴 | CR-PASS | 本批实际实现 `171-B N-01`（`acl.ts` 懒主体结果、降级推导、Spec 177 诊断合同）＋定向测试 64/64 绿＋ACL 等价回归 75/75 绿；`typecheck` 绿；Docker split 实跑后置 |
| T5a 0173 去重 | CR-PASS | 本批实际交付 `T00` 夹具脚本与 15 项测试；T01–T06 主路径沿用既有提交（未在本批重写），定向测试 81/81 绿；`TableWhitelist.tsx` 浏览器证据后置 |

### 覆盖范围说明

- **T2**：本批 diff 只覆盖 `171-B N-01` 的两层索引替换、懒主体组合、降级推导与 Spec 177 诊断；`171-0` 预检、`171-A/T01B` 交接边界和 `171-C N-02` 只到代码级就绪（监听/端口测试已绿），Docker split 实跑后置。
- **T5a**：本批新增 `T00` 夹具脚本与测试；`T01–T06` 运行代码沿用既有历史提交，本轮仅复核接线与定向回归。
- **原报告修订**：初稿中的 `380/380` 与 `81 项` 中 `380/380` 缺少可复现命令指针，已撤回；本版改用下方可复现的 75/75 ACL 等价回归与 81/81 T5a 主路径回归。81/81 保留，因为已用精确 7 文件命令复跑。

## 警告项

1. `lint:spec-docs` 的 23 项失败为 HEAD 存量，本批 0 新增；后续须基线登记或修复。
2. `REQ-0117` 的 byUserId 增量机制被 N-01 取代；后续需在台账或 Spec 补记机制演进。
3. `INDEX.md`／部分 backlog 正文仍残留 S3 表述；建议在 T8 文档卫生批处理。
4. `e2e-ledger` 中 `REQ-0172` 备注与测试台 FAIL 现值不一致；不在 T1 范围。
5. 当前工作区混有预收口文档与本批变更；提交时须拆分，确保 B0 commit 只含 T1/T2/T5a 文件。
6. `seed-rwd0173-fixtures.mjs --apply` 会写运行容器；当前只允许 dry-run 或后续在隔离栈显式执行。
7. `lint:design-system` 已实跑通过；本批未改前端组件，浏览器证据后置不影响该门禁。

## 验证命令

```bash
npm run lint:status-vocab
npm run lint:inventory-stage
npm run lint:status-funnel
npm run lint:e2e-ledger
npm run lint:release-ledger
npm --prefix webui run typecheck
npm --prefix webui run lint:design-system
npm run uat:rwd0173:fixtures:test
```

T2 定向 Vitest（64/64）：

```bash
cd webui && npx vitest run \
  server/__tests__/acl-compile-diagnostic.test.ts \
  server/__tests__/policy-commit-lazy-subjects.test.ts \
  server/__tests__/acl-req0143-compile.test.ts \
  server/__tests__/policy-compile.test.ts \
  server/__tests__/policy-runtime-i6.test.ts \
  server/__tests__/acl-preparation-port.test.ts \
  server/runtime/split-runtime-gate.test.ts
```

T2 ACL 等价回归（75/75）：

```bash
cd webui && npx vitest run \
  server/__tests__/acl-capability.test.ts \
  server/__tests__/acl-compile-diagnostic.test.ts \
  server/__tests__/acl-preparation-port.test.ts \
  server/__tests__/acl-req0143-compile.test.ts \
  server/__tests__/authorization-guard-cutoff.test.ts \
  server/__tests__/authorization-write-edit-admission.test.ts \
  server/__tests__/authorization-write-liveness-contract.test.ts \
  server/__tests__/policy-commit-lazy-subjects.test.ts \
  server/__tests__/policy-compile.test.ts \
  server/__tests__/policy-runtime-i6.test.ts
```

T5a T01–T06 主路径回归（81/81）：

```bash
cd webui && npx vitest run \
  server/__tests__/query-guardrails.test.ts \
  server/__tests__/ambiguity-catalog-share.test.ts \
  server/__tests__/source-descriptions-index-cache.test.ts \
  server/__tests__/enabled-table-identity.test.ts \
  server/__tests__/live-catalog.test.ts \
  server/__tests__/admin-governance-observability.test.ts \
  server/__tests__/governance-cold-miss-bench.test.ts
```
