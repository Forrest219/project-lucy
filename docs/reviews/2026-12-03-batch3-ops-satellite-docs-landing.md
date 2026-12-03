# Batch 3｜0175–0179 卫星文档登记落地

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-03 |
| 授权 | 委托人「批准第三批」＝登记＋一致性＋Codex；**不含**运行开发、demo split、TB-D2、push |
| 范围 | REQ-0175–0178（0182 子波）＋REQ-0179（正交）＋设计／Program 交叉引用 |
| 非范围 | 0170／0165／012x 运行；主列车 0172／0173；G-DOC-B1；demo split／`package.json` `demo:upgrade:split` |

## 落地清单

| 项 | 状态 |
|---|---|
| backlog「草稿／评审中」表：0175–0182＋0180／0181 | 已登记；**未入活跃主表** |
| UAT INDEX：五套 NOT RUN | 已登记；登记≠执行 |
| entries 授权边界写明未入活跃主表／Batch 3 | 已回写 |
| C3／设计／Program ↔ [0161 §5.2.1](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) | 已钉权威；摘要不得替代 |
| 0179 标明非 0182 子波 | 设计＋entry＋INDEX |
| 进度板 Batch 3 授权与 TB-S 行 | 已更新 |
| Codex 复审 | [首轮退回](2026-12-03-batch3-ops-satellite-docs-codex-review.md) · [复审有条件通过](2026-12-03-batch3-ops-satellite-docs-codex-rereview.md) · [残项复审有条件通过](2026-12-03-batch3-ops-satellite-docs-codex-rereview2.md)；H 高项闭合；rereview2 §5 残项（MIP 链／「不适用：」前缀／画像锚点）已再修；仍 S1／NOT RUN／未开发授权／G-DOC-B1 未过 |
| suite-faces＋MIP | 五套 strict；功能边界豁免；suite 链 `../mcp-inquiry-performance/` |

## 纪律提醒

- **入池叙事／草稿登记 ≠ 终稿确权 ≠ 开发授权 ≠ UAT PASS ≠ 可上线**
- C1b（0176）开发前置未满足；不得主张语义发布可开工
- 本批不放行 G-DOC-B1（仍缺 D2＋D4）
