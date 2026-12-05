# TB-D4｜D1–D3 写权文档复审与 G-DOC-B1 放行候选

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-03 |
| 编排 | [Taskboard](../plans/lucy-20261203-s2-s3-s4-dependency-taskboard-plan.md) Lane D · TB-D4 |
| 批次 | Batch 4 |
| 上游 | TB-D1 DONE；TB-D2 本批；TB-D3 DONE（[对照](2026-12-03-tb-d3-write-right-alignment.md)） |
| 权威 | [REQ-0161 §5.2.1](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) |
| 结论 | **G-DOC-B1 DONE**（文档门禁）。Codex：[Batch 4 通过](2026-12-03-batch4-tb-d2-d4-codex-review.md)（阻塞 0）。≠ UAT PASS；≠ 可上线；≠ 0170 开发授权 |

## 复审范围

| 源 | 证据 |
|---|---|
| D1 | 0161 Spec v0.5 §5.2／§5.2.1 |
| D2 | [0171 对照](2026-12-03-tb-d2-write-right-alignment.md)；0171 Spec §2／SC-05；Plan T09／Wave 3 |
| D3 | [0170／概念对照](2026-12-03-tb-d3-write-right-alignment.md) 1a–3h |

## 抽检要点

1. **首次**：无写／仅概念只读 → 任一 `write: true`：须持久吊销后重签（0161／0170／0171／概念一致）。
2. **扩权**：已有有效写权双向扩权：所有者复核、原单钥可用、不重复整钥吊销（0171 不得误标首次）。
3. **恢复**：未确认写权与受影响概念写同围栏；已吊销不复活（0161 §5.2.4；0171 恢复句；D3 3e–3h）。

## 非本结论

- 不证明运行实现已对齐；主列车 UAT 仍可 FAIL／BLOCKED。
- 不放行 LCR 整套 PASS（夹具／实现另轨）。
- demo split／0175–0179 开发不在本批。
