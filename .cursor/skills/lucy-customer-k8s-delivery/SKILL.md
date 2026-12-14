---
name: lucy-customer-k8s-delivery
description: >-
  Use when the user asks to 出客户包、打客户 amd64 镜像、K8s integration 交付包、
  Forrest219/lucy-customer-delivery Release、公共发布 --public-release、
  镜像瘦身／虚胖／GitHub 2GiB、或复盘／重跑 2026xxxx-rN 客户交付；also when
  packaging customer K8s offline tarball + Helm dual-release after a product
  line bump (0.30／0.35…).
---

# Lucy 客户 K8s 交付包（Agent 编排）

本 Skill 仅作导航，人工、Cursor、Codex 和 Claude Code 共用[统一出包 SOP](../../../docs/runbooks/lucy-customer-image-delivery-sop.md)和[逐批清单](../../../docs/runbooks/lucy-customer-image-delivery-checklist.md)。使用 `npm run delivery -- plan <版本> <提交> <修订号>`。不自动选择分支 tip、推送、上传或提升 Latest。

- 正式生成镜像前等待委托人确认。构建、封包、公开分发和服务器操作分别核实授权。不得代填确认或伪造门禁记录。
- [镜像技术判据](../../../docs/runbooks/customer-amd64-image-build-checklist.md)与[升级交付清单](../../../docs/runbooks/customer-v2-upgrade-release-checklist.md)继续生效。内部补证参考[待测包原则](../../../docs/runbooks/customer-k8s-test-package-principles.md)。本机 demo 不走客户出包流程。
- [瘦身验收参考](references/slim-and-verify.md)和[历史事故](../../../docs/lessons/2026-12-02-customer-image-docs-qa-bloat.md)供排查使用。回报实际阶段、制品身份、证据与缺口。
