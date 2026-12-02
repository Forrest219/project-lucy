# S5 批次：浏览器维缺口台账

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-30（Asia/Shanghai） |
| 授权 | 委托人认同「压力档 ≠ 浏览器真实」两维正交，并批准补录浏览器维缺口 |
| 范围 | 本分支相对 `main` 新增且已 **S5** 的 Spec 批次（见既有 [表述优化记录](2026-11-30-s5-clarity-uat-tier-optimization-record.md)） |
| 边界 | **不重开 S5**；不回补压力档；本台账 ≠ 可上线 |

## 0. 两维正交

| 维 | 问的是 | 不得用另一维冒充 |
|---|---|---|
| **压力／规模** | 大目录、混压、慢源下是否仍可用 | lean 浏览器绿 ≠ 规模 PASS |
| **浏览器真实** | 人在前台是否看得见、主路径是否可点通（Chrome＋即时计时，与 API 分列） | 组件测／纯 MCP PASS ≠ 用户场景 UAT PASS |

口径：[`CONVENTIONS.md`](../qa/uat/CONVENTIONS.md)「WebUI：浏览器＋计时强制」；压力档命名见 [scale-baseline §0](../qa/uat/scale-baseline.md)。

## 1. 真缺口（用户可见面＋无浏览器证据）

| Spec | 功能合同出口 | 浏览器维 | 处置 |
|---|---|---|---|
| **REQ-0129** 行权限 Phase 0 | 组件测；S5 已收口 | **已补** | 另案套件 [`UAT-SUITE-ROW-POLICY-UX-BROWSER-SMOKE`](../qa/uat/suites/row-policy-ux-browser-smoke/suite.md)（lean；**PASS** [2026-11-30-cursor-rp-bs](../qa/uat/suites/row-policy-ux-browser-smoke/runs/2026-11-30-cursor-rp-bs.md)）；**不挡**原 S5 |
| **REQ-0130** 行权限向导 | 组件／接口测；S5 已收口 | **已补**（CTA／步骤；dryRun 可选臂 SKIPPED） | 同上套件 **PASS**；大目录流畅度仍归 **REQ-0131／`UAT-PDS-08`**（压力＋浏览器叠维） |

## 2. 故意无浏览器（非疏漏）

| Spec | 原因 |
|---|---|
| P1-88 | 纯 MCP 敏感元数据 |
| P1-90／P1-91 | 纯 API／MCP；不改 WebUI |
| REQ-0119 | 容量／背压；本轮无浏览器臂（IMC-09=N/A） |
| REQ-0122／0125 | 纯 MCP／Agent；Spec 豁免浏览器 |
| REQ-0124 形状／QDS | 纯 MCP 明细／压力 |

## 3. 浏览器维已覆盖（本批对照）

| Spec | 证据 |
|---|---|
| REQ-0123 | 正式浏览器 UAT PASS |
| REQ-0129／0130 | lean 浏览器冒烟 PASS（[rp-bs](../qa/uat/suites/row-policy-ux-browser-smoke/runs/2026-11-30-cursor-rp-bs.md)） |
| REQ-0117 | AWW-08 前台 Chrome |
| REQ-0126 | QB-07 浏览器确认面 |
| REQ-0127 | `/admin/audit` 浏览器臂 |
| P1-84 | 公共入口前台＋`primaryReady` |
| P1-89 写诚实 | SC-08 浏览器面 |

## 4. 另案套件纪律

1. 档位默认 **lean**；**禁止**用本冒烟主张 `scale`／`target-3m`／高压 PASS。
2. PASS 后可主张「用户场景浏览器冒烟 PASS」；**不得**回写「原 Spec 功能合同因本套件才收口」或改阶段离开已收口史实。
3. 缺前台浏览器或有效计时 → `BLOCKED`；禁止 vitest／CR 冒充本套件 PASS。

## 5. 变更指针

- 测试台 INDEX：`UAT-SUITE-ROW-POLICY-UX-BROWSER-SMOKE`
- e2e-ledger：REQ-0129／0130 测试台列挂另案套件（原出口仍为组件测）
- Spec 闭口「另案」句指向本套件
