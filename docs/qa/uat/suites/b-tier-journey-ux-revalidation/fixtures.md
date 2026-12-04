# BTJ fixtures

本套件**不**另立规模数字。B 档水位一律引用：

- 全局 SOT：[`docs/qa/uat/scale-baseline.md` §1.4](../../scale-baseline.md)（`target-10k`）
- 夹具合同：[REQ-0186 Spec](../../../../specs/lucy-20261204-target-10k-scale-baseline-spec.md)
- 总册合同：[REQ-0187 Spec §2](../../../../specs/lucy-20261205-b-tier-journey-ux-revalidation-spec.md)

## 三面映射（与 Spec §2.1 同码）

| face | 代表 REQ | Suite ID |
|---|---|---|
| `governance` | REQ-0158 | `UAT-SUITE-ENABLED-TABLES-ENTER-PERF` |
| `governance` | REQ-0131 | `UAT-SUITE-PAGE-DOM-SCALE`（PDS-08／Role） |
| `governance` | REQ-0154 | `UAT-SUITE-ACCESS-MAP-ENTER-PERF` |
| `governance` | REQ-0145 | `UAT-SUITE-ADMIN-LIST-FIRST-PAGE` |
| `governance` | REQ-0143 | `UAT-SUITE-AUTHORIZATION-WRITE-LIVENESS` |
| `ops` | REQ-0159 | `UAT-SUITE-ADMIN-USAGE-ENTER-PERF` |
| `ops` | REQ-0153 | `UAT-SUITE-ADMIN-AUDIT-TURNS-FIRST-PAGE` |
| `ops` | REQ-0150 | `UAT-SUITE-OVERVIEW-ACTION-LIGHT` |
| `publish` | REQ-0156 | `UAT-SUITE-PUBLISH-CONTENT-SCAN-HOTPATH` |
| `publish` | REQ-0160 | `UAT-SUITE-WIKI-SKILL-ENTER-PERF` |

差集（缺映射旅程）→ 先入常青池新 ID，再扩本表；不得在 fixtures 手写与 §1.4 冲突的表数。

## 命令入口

```bash
# 总册门禁（实施后）
npm run uat:b-tier-journey-ux:preflight
# 或
node scripts/uat/b-tier-journey-ux-preflight.mjs

# 依赖的 B 档夹具断言（REQ-0186）
npm run uat:scale-baseline:check:target-10k
# 或（0186 落地前等价）
node scripts/uat/check-uat-scale-baseline.mjs --profile target-10k
```

## 禁止

- 在 lean／未 ensure 的 scale／仅 `target-3m` 栈上主张本套件核心门禁 PASS。
- 用本套件跑次改写任一消费者套件 INDEX 为 PASS。
- 在 fixtures 复制第二套发现／启用／宽 Role 下限数字。
