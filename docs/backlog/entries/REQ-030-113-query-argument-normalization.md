# REQ-030-113 查询参数推断与歧义修复

P1-92 · P1 · 目标 v0.45.0 · 不入核心分母。原 P1-87 与归档号重复，2026-12-14 调整关联号，稳定 REQ 不变。2026-12-14 随并行 Plan 批准开发、跑次与镜像重建授权。

[098 三轮复盘](../../qa/uat/suites/context-content/runs/2026-12-13-kimi-s3-uat.md)中，单来源角色能答对，多来源角色仍在首查失败。问数方需要在不收窄权限的前提下选对来源，修复后继续原问题。

目标为唯一来源自动限定，多来源安全修复并可复制重放。独立验收后供 098 引用，不承诺所有宿主采纳率。[Spec](../../specs/lucy-20261214-query-argument-normalization-spec.md) · [Plan](../../plans/lucy-20261214-query-argument-normalization-plan.md) · [UAT](../../qa/uat/suites/query-argument-normalization/suite.md)


2026-12-14 对抗性评审后，验收补入同名与异构双源、规范化幂等、跨身份隔离、业务语言澄清及确认后撤权。用户无需填写内部标识。独立判定后再由 098 引用，未执行验收。


R2 修订（v0.3）。按 QAN-04a–c 分开冻结连接与联接身份，跑 QAN-07e 的不可区分、暂停和恢复。确认业务条件明确时零额外追问。

R3 修订与[终审](../../reviews/2026-12-14-req030-113-114-spec-final-review.md)（v1.0）。QAN-07e 分开验证宿主暂停与固定报文拒绝。S2，待开发授权。

R4（2026-12-14）：委托人批准执行 [REQ-030-113／114 并行 Plan](../../plans/lucy-20261214-req030-113-114-s5-parallel-plan.md)（G-DEV／G-UAT／G-BUILD ≤3）。现值 S3，注入面实现与回归断言已落地，套件 NOT RUN。
