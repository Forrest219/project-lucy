## 发版 PR：v<version>

> 用 `node scripts/release/release-runner.mjs plan <version>` 预检。
> **铁律**：CHANGELOG 是 release notes 唯一源；一个发版 PR 收敛所有文档；打 tag 前**停止点**等委托人授权。
> 参考 [lucy-release skill](../../.cursor/skills/lucy-release/SKILL.md)。

### 版本与提交

- 产品版本：`<X.Y.Z>`
- 锁仓提交：`<40-char SHA>`（= 打 tag 的提交 = 当前 HEAD）
- tag：`v<version>` → 上述提交
- 修订号：`YYYYMMDD-rN`（客户包时）

### 文档收敛（必须全在这个 PR）

- [ ] `CHANGELOG.md` 有 `## <version>` 段（Added / Changed / 发布边界）
- [ ] `docs/releases/v<version>.json` 台账已回填（`commit` + `runs[]` + `gates[]`）
- [ ] `docs/releases/v<version>-release-notes.md` 从 CHANGELOG 提取（单源，禁手写）
- [ ] 所有 Spec「目标版本」与常青池 `targetVersion` 一致（防 REQ-0273 类漏改）
- [ ] `v<version>-scope.md` 范围裁剪已记录（BLOCKED / NOT RUN 如实登记）

### 门禁

- [ ] `npm run lint:release-consistency` 绿
- [ ] `npm run lint:release-ledger` 绿
- [ ] `npm run lint:spec-docs` 绿

### 停止点（打 tag 前）

- [ ] 报告全 SHA / 平台 / builder / 风险
- [ ] 委托人**明确同意**打 tag（tag 会启动发布 CI）

### 发布（打 tag 后）

- [ ] tag CI 绿（四项保护 + `customer-amd64-native`）
- [ ] 回填 `runs[]`（main push + tag run）
- [ ] `gh release create --notes-file <(sed -n "/^## <version>/,/^---/p" CHANGELOG.md)`
- [ ] 核 Release body == CHANGELOG 段（`lint:release-consistency`）

### 客户交付（可选，独立授权）

- [ ] `delivery plan/preflight/build/package/verify`（`lucy-amd64`，linux/amd64，G1–G8）
- [ ] 交付包 `lucy-k8s-integration-delivery-<rev>.tar.gz` + 校验
