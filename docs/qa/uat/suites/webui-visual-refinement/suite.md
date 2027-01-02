# UAT-SUITE-WEBUI-VISUAL-REFINEMENT — REQ-0214 28 入口视觉精修

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-WEBUI-VISUAL-REFINEMENT` |
| 总账／需求 | **REQ-0214**（伞形子项 4/4） |
| 修复合同 | [Spec](../../../../specs/lucy-20261207-webui-visual-refinement-spec.md) v0.4／[Plan](../../../../plans/lucy-20261207-webui-visual-refinement-plan.md) v0.4（SC-01–SC-08） |
| 目标 | 在冻结 7 分组／28 入口 IA 的前提下，验收同类页面同一骨架、密度、动作层级与状态表达 |
| 范围 | 28 个主导航入口；表编辑器、登录页、帮助中心按子 Plan 另计，不混入 28 分母 |
| 最低夹具档 | `lean`（引用 [scale-baseline §0](../../scale-baseline.md#0-环境档位选型leanscale)） |
| 状态 | **NOT RUN**（S1 v0.4 合同已刷新；待再确权与 S3；目标 `v0.46.5`） |
| 边界 | 本套件只判断 4/4。九页定点修复 PASS 不代替本套件。SC-08 只覆盖当次批次实际改动对应的 `UX-*`。≠ 可上线 |

## 必做用例

| ID | 对应 Spec | 必做 | 要点／入口 |
|---|---|---|---|
| `UAT-VR-R0` | 环境 | 是 | 隔离 `lean` demo healthy；管理员登录；真实前台 Chrome；`1440×900` 与 `1280×800` |
| `UAT-VR-01` | SC-01／SC-02 | 是 | 28 入口均有精修清单；同类页面同一骨架与动作层级；页头动作 ≤ 3、primary ≤ 1 |
| `UAT-VR-02` | SC-03／SC-04 | 是 | 列表页统一 `pl-data-grid`、`MetricCard` 与共享筛选输入；空／加载／错误／0 条态有原因与下一步 |
| `UAT-VR-03` | SC-05／SC-06 | 是 | 长 ID／哈希与关键列在 `1280×800` 不被裁切；28 入口两视口无阻断性溢出 |
| `UAT-VR-04` | SC-07 | 是 | 视觉值只从 token 取值；`lint:design-system` 无新增违规 |
| `UAT-VR-05` | SC-08 | 是 | 当次批次实际改动对应的 `UX-*` 经浏览器复核后才写 Verified |
| `UAT-VR-06` | SC-01／SC-02／SC-03／SC-04／SC-05／SC-06 | 是 | 1280×800 同一三行样例，首条数据行顶边距视口顶部 ≤320px 且三条完整。展开修复不推移背景名册，关闭归还焦点。总量、活跃、调用、异常均可查口径，时间窗只改变相关字段。已禁用无匹配仅一处清除，保留本页范围。1440×900 复核长名称、状态不拆字、操作可达。 |

## 分列计时证据

跑次报告须分别列出浏览器耗时与同窗口 API 耗时。未实跑前 INDEX 保持 `NOT RUN`。
