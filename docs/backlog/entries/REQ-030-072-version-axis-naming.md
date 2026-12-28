# REQ-030-072 版本轴分工与命名规约

历史别名 P1-51。P0，目标 [v0.45.0 预览](../../releases/v0.45.0-scope.md)。不入核心分母。状态见[主 Spec](../../specs/lucy-20261118-version-axis-naming-spec.md)，执行顺序见[配对 Plan](../../plans/lucy-20261118-version-axis-naming-plan.md)。原第二阶段已于 2026-12-27 拆至 [REQ-0332](REQ-0332-version-axis-candidate-delivery.md)，本条不再跟踪候选号、晋级或交付追溯。

## 使用场景

安装主干构建后，运维人员希望知道当前测试的是哪一版，能否按正式版引用，以及如何复现。开线前，不同提交的 Docker 测试实例都返回旧数字，主干的版本一致性检查不能发现预览计划与实际数字版本错位。该错位是本条要解决的问题，不是现行主干产品号。

## 范围

确认开发目标后，用独立版本变更同步开线。日常 Docker 安装可读到如 `0.45.0 Preview` 和构建提交，已有数字接口保持兼容。CI 能识别全部投影一致却还停在旧版本的情况。

2026-12-27 委托人要求参考 Codex 推进定稿。v1.0 已通过独立终审。同日机制合入 [PR #270](https://github.com/Forrest219/project-lucy/pull/270)，计划登记 [PR #272](https://github.com/Forrest219/project-lucy/pull/272)，开线 [PR #273](https://github.com/Forrest219/project-lucy/pull/273)。现行主干 `VERSION=0.45.0`，已开线日常构建展示 `0.45.0 Preview`。未重建的旧实例保持旧身份。开发数字、安装标识与受控写入分别验证。沿用旧版页面隐藏工作树状态的约定。同日委托人批准把原第二阶段拆到 REQ-0332，并暂缓开发。同日批准一期推进 S5。

[UAT-SUITE-REQ030-072-VERSION-PREVIEW](../../qa/uat/suites/req030-072-version-preview/suite.md) · [终审](../../reviews/2026-12-27-req030-072-phase1-final-review.md) · [收口](../../reviews/2026-12-27-req030-072-s5-closure-record.md)。机制、计划登记和 0.45.0 开线已合入主干。打标签、发布或部署仍分别确认。

机制已完成[交叉审查](../../reviews/2026-12-27-req030-072-phase1-cr.md)。开线后复验见 [2026-12-27 开线后复验](../../qa/uat/suites/req030-072-version-preview/runs/2026-12-27-post-open/report.md)，测试台 PASS WITH FINDINGS。隔离实测保留为历史。开线不等于已发布或可上线。
