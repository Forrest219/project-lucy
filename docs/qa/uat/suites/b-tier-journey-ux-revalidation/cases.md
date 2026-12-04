# BTJ cases

映射与门禁口径唯一引用 [Spec §2](../../../../specs/lucy-20261205-b-tier-journey-ux-revalidation-spec.md)／[fixtures.md](fixtures.md)；本表不复制第二套水位数字。

| ID | 对应 SC | 步骤摘要 | 通过条件 |
|---|---|---|---|
| BTJ-R0 | — | 栈 healthy（或可执行脚本）；记录是否具备 `target-10k` check 入口 | 环境可探测；缺入口记 BLOCKED 原因，不得假 PASS |
| BTJ-01 | SC-01 | 核对三面映射：治理／运维／发布均 ≥1 套件；与 Spec §2.1／fixtures／preflight 同码 | 三面无空面；清单一致 |
| BTJ-02 | SC-02／SC-05 | 在已灌 `target-10k` 栈上跑 `npm run uat:b-tier-journey-ux:preflight`（或 node 等价） | 退出 **0**；stdout 含 B 档门禁 OK；**同时**声明不主张消费者 PASS |
| BTJ-03 | SC-03 | 对抗：lean／仅 `target-3m`／0186 check 非零时跑 preflight | **必须**非零；打印缺口／阻断 |
| BTJ-04 | SC-04 | 核对 suite／INDEX／跑次模板文案含「总册≠消费者 UAT PASS」 | 文案存在；不得把总册绿回填消费者 INDEX |
| BTJ-05 | —（可选） | 导出三面映射 JSON／Markdown 归档到 `inbox/` | 仅观测；缺跑记 SKIPPED |

## 判定提示

- BTJ-02 未跑而 BTJ-01 文档绿 → 整套仍 **NOT RUN**／不得核心 PASS。
- 消费者套件在 B 档上的浏览器 PASS／FAIL **另账**，不写入本套件结果列冒充。
