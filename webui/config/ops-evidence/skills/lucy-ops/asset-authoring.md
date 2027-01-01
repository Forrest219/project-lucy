---
name: asset-authoring
title: 资产编写与上下文容量自查指引
version: 1.0.0
domain: lucy-ops
status: published
roles_allowed: [lucy_ops_reader, lucy_admin]
triggers:
  - "编写 Skill"
  - "编写 Wiki"
  - "导入语义 YAML"
  - "容量建议"
description: 治理与运维作者在写入 wiki、skill 或语义 YAML 前的上下文容量自查规则。
---

# 资产编写容量自查指引

<!-- capacity-threshold:4000 -->
<!-- capacity-rules:start -->
1. 写入或修改 wiki、skill、表级语义 YAML 前，有本地仓库时先运行 `npm run capacity:check -- <路径>`。
2. 无本地仓库时，先调用对应预览入口（`/api/skills/preview`、`PUT /api/wiki/:key?dryRun=true` 等）读取 `capacity`。
3. 返回 `advise` 时优先拆分：入口仅保留摘要与路由，细节拆到同域引用文件或多个页面。
4. 返回 `unmeasured` 时不做容量判断，照常走既有校验与保存流程。
5. 第一期只提示不阻断，不因容量建议拒绝合法保存或删除存量资产。
6. 内置模板变更须同步官方副本并在修改前登记旧摘要。
<!-- capacity-rules:end -->
