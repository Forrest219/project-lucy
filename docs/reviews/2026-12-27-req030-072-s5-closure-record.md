# REQ-030-072 S5 功能合同收口记录（2026-12-27）

| 字段 | 内容 |
|---|---|
| 需求 ID | [REQ-030-072](../backlog/entries/REQ-030-072-version-axis-naming.md)（历史别名 P1-51） |
| Spec / Plan | [Spec v1.4](../specs/lucy-20261118-version-axis-naming-spec.md) · [Plan v1.4](../plans/lucy-20261118-version-axis-naming-plan.md) |
| 终稿确权与评审 | [一期终审](2026-12-27-req030-072-phase1-final-review.md) · [交叉审查](2026-12-27-req030-072-phase1-cr.md) · [浏览器复核](2026-12-27-req030-072-browser.md) |
| 代码提交 | 机制 [PR #270](https://github.com/Forrest219/project-lucy/pull/270)，计划登记 [PR #272](https://github.com/Forrest219/project-lucy/pull/272)，开线 [PR #273](https://github.com/Forrest219/project-lucy/pull/273)。开线后复验主干 `b352f3be7c9f12ee522d8b5e0d7530ec00d8aab4` |
| UAT 套件与跑次 | `UAT-SUITE-REQ030-072-VERSION-PREVIEW` · [2026-12-27 开线后复验](../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-post-open/report.md)（**PASS WITH FINDINGS**） · 隔离跑次 [2026-12-27-preview](../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-preview/report.md) 保留为历史，不代替本轮 |
| 结论 | **S5｜一期开线与 Preview 功能合同已收口（UAT PASS WITH FINDINGS）** |

## 收口范围

功能合同 PV-01 至 PV-12：开线一次、数字投影一致、日常 Docker 显示 Preview 与构建提交、双接口同源冻结身份、预览不能走发布写路径、旧实例与合法问数继续可用。原第二阶段已拆至 [REQ-0332](../backlog/entries/REQ-0332-version-axis-candidate-delivery.md)，暂缓开发，不在本条收口。不含打标签、发布、客户出包与整版上线。

## 收口依据

1. 开线后主干镜像 B 显示 `0.45.0 Preview` / `b352f3be7`，与 `/api/version`、`/api/health` 及 `/usr/share/lucy/build/` 一致。同号不同提交 C 可区分。真旧 A 保持 `0.44.2`。
2. 真实前台 1440×900 覆盖直接访问、菜单进入、dirty 隐藏、旧接口、加载、失败、空响应、冲突、复制失败与恢复，并留下分列计时。
3. 纯 MCP 问数在 A/B/C 均返回同一区域销售额。匿名与未授权边界保持。
4. 独立项目完成旧号 → Preview → 回切旧号。错装与停容器核对失败。
5. 版本、准入、工作流与升级单测通过。`gate:k8s-static` 通过。

## 保留 Finding

见开线后跑次 F-01 至 F-05。H3 真集群、真实保护分支与远端发布写未验，不阻断本条 Docker Preview 功能合同收口。
