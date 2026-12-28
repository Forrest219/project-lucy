# UAT-SUITE-USER-SELF-SERVICE-PORTAL

> **[验证边界](cases.md#验证边界)**　继续定向审计复验。诊断对照不替代正式验收。

| 字段 | 值 |
| --- | --- |
| 套件 ID | `UAT-SUITE-USER-SELF-SERVICE-PORTAL` |
| 关联需求 | `REQ-0311` |
| 目标版本 | `v0.46.0` |
| 当前状态 | `FAIL`（[2026-12-24 跑次](runs/2026-12-24-cursor-req0311-lean-docker/report.md)；USP-01／USP-15 失败，其余未全量或 BLOCKED；UAT-MIP NOT RUN） |
| 关联 Spec | [`lucy-20261224-req0311-user-self-service-portal-spec.md`](../../../../specs/lucy-20261224-req0311-user-self-service-portal-spec.md) |
| 关联 Plan | [`lucy-20261224-req0311-user-self-service-portal-plan.md`](../../../../plans/lucy-20261224-req0311-user-self-service-portal-plan.md) |
| 用例清单 | [`cases.md`](cases.md) |
| 测试夹具 | [`fixtures.md`](fixtures.md) |
| 跑次 | [`runs/README.md`](runs/README.md) |
| 确权依据 | [S2 终稿确权与导航独立确认记录](../../../../reviews/2026-12-24-req0311-s2-final-review.md) |
| 最后更新 | 2026-12-24 |

## 覆盖范围

以 Spec §3–6 为判据。验证身份与控制面隔离、凭证全周期、批次转交、权限投影、个人日志、旧客户端和失效恢复。功能夹具为 Docker lean，复用隔离卷并小批量自建。因代理传递凭证归属，采用 `mip linked`，关联 [UAT-MIP](../mcp-inquiry-performance/suite.md)，实际跑次待执行。

## 准入与退出条件

- S2 确权与导航 IA 独立确认已完成。准入仍需 S3 开发授权、Wave 1–3 实施完成、自动化通过及夹具复核完成。
- 退出需 USP-R0、USP-01–USP-17 全 PASS，受影响 UAT-MIP 场景有通过的真实跑次，SC-01–16 与 E1–E45、Q1–Q6 逐项勾连。失败、未执行和缺证均不能判 PASS。
- 记录版本、环境、身份、前态、操作、预期、实际、恢复后态及证据路径。真实前台 Chrome 1440×900 分列导航至 primaryReady、交互完成与 API 耗时。截图、响应和下载检查仅存脱敏结果，禁止归档明文、完整哈希、Cookie、原配置或未清洗 HAR。结果回填 INDEX、Plan 和台账。
