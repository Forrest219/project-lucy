---
name: lucy-release
description: Plan or review a Lucy release. 定版、切版、打 tag、审批、发布、核对 Latest 或返回下载链接。
---

先读仓库根目录的 AGENTS.md 和[定版至链接回执](../../../docs/runbooks/lucy-release.md)，依正文逐阶段执行，默认只读。

从仓库根运行 `node scripts/release/release-runner.mjs status X.Y.Z --json`，替换目标版本。已打标先对账，未打标核对切版和受保护审批。

报告正式链和客户交付各自的证据、缺口与下一步。无工具时标明未执行。打标及自动写入、构建、封包、公开、Latest、部署分别核对当次授权。失败停原批，禁止自动重发。
