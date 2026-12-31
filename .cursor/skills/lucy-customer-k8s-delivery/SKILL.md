---
name: lucy-customer-k8s-delivery
description: Plan Lucy customer offline delivery. 客户 amd64 镜像、K8s 出包、镜像瘦身、双 Release、复验和下载。
---

先读仓库根目录的 AGENTS.md 和[定版至链接回执](../../../docs/runbooks/lucy-release.md)，依正文逐阶段执行，默认只读。

先读 [出包 SOP](../../../docs/runbooks/lucy-customer-image-delivery-sop.md)和[逐批清单](../../../docs/runbooks/lucy-customer-image-delivery-checklist.md)。在仓库根用实值运行 `npm run delivery -- plan X.Y.Z SHA REV`。按 L0/L1/L2 选择路径，正式生成镜像前等待委托人确认。

保留[技术判据](../../../docs/runbooks/customer-amd64-image-build-checklist.md)、[升级清单](../../../docs/runbooks/customer-v2-upgrade-release-checklist.md)、[待测包原则](../../../docs/runbooks/customer-k8s-test-package-principles.md)、[瘦身参考](../../../.cursor/skills/lucy-customer-k8s-delivery/references/slim-and-verify.md)和[历史事故](../../../docs/lessons/2026-12-02-customer-image-docs-qa-bloat.md)。本机 demo 不走客户交付。

报告正式链和客户交付各自的证据、缺口与下一步。无工具时标明未执行。打标及自动写入、构建、封包、公开、Latest、部署分别核对当次授权。失败停原批，禁止自动重发。
