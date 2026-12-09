# 错题：为 ops 窗口提速的 size／mtime 复用落到全部「现取」调用方，同长度改写后读到旧来源映射

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-09 |
| 标签 | `contract-stack` `gate-gap` `sev-med` |
| 环境 | 本机 `lucy-v0.41`；`77b8f868` 未推送到任何远端、未进任何 tag，约 29 分钟后由 `6d4df3de` 修复 |
| 相关 | [REQ-0173 Spec](../specs/lucy-20261202-runtime-work-deduplication-spec.md)（修订记录 2026-12-09）；`77b8f868`（引入）；`6d4df3de`（修复） |
| 状态 | `mitigated`（代码已修复并完成本机 Day-0；同类 stat 缓存见 §6） |

## 1. 症状与影响

- `loadSourceMapSnapshot({ fresh: true })` 本应每次按磁盘重建来源映射。`77b8f868` 之后，只要 Manifest 树的「相对路径｜size｜mtimeMs」指纹不变，就直接复用常驻结果。
- 复用对全部 5 个调用方生效，不只是提交里说明的 ops 确认窗口：`policy-snapshot.ts:73`、`roles.ts:296`（Role 保存预览与提交）、`caliber-binding-registry.ts:468`、`wal-ops-dependency-runtime.ts:149`、`ops-ktx-shared-inputs.ts:337`。
- 后果：同长度改写（例如对调两个来源的物理表名）且 mtime 被保留时（`cp -p`、`rsync -t`、解包、粗粒度时间戳文件系统），Role 预览、策略快照与口径绑定会继续使用旧映射，表现为授权落到错误的物理表。
- 实际影响：仅本机分支，未进入 demo 镜像以外的任何环境，未见客户侧暴露。

## 2. 复现要点

1. 准备两个来源 `t1 → dataforai.uat_d1fix_t1`、`t2 → dataforai.uat_d1fix_t2`，Role 选中 `t1`。
2. 对 Role 做一次非纯工具变更的 PATCH dryRun，记下 `compileInputsDigest`。
3. 在 Manifest 中对调两行 `table:`（字节长度不变），用 `touch -d @<原 mtime>` 拨回 mtime。
4. 再做一次 PATCH dryRun：正确行为是摘要变化；有缺陷时摘要不变。

单元级复现：`webui/server/__tests__/source-map-snapshot.test.ts` 的 "fresh sees a same-size edit even when mtime is restored"。

## 3. 根因

- **合同**：REQ-0173 Spec「MCP 目录权威来源」规定 TTL、mtime、watcher 均不能作为语义目录权威凭据；提交按「ops 窗口持锁，文件不会变」的局部前提做了全局改动。
- **实现**：复用判断写进共享函数 `loadSourceMapSnapshot`，没有用显式参数把它限定在持 D／P／C／L 锁的 ops 作用域；并且指纹在构建之后才读取（`acl.ts` 构建在前、登记指纹在后），构建期间的改写会被当成「未变」。
- **数据**：size＋mtimeMs 不能区分同长度改写，而保留 mtime 的复制和解包是常见运维动作。

## 4. 为何漏检

- 新测试只覆盖「树不变则零重建」和「新增文件则重建」，没有覆盖「内容变而 size／mtime 不变」这一反例。
- 提交说明里的作用域（ops 窗口）与代码实际作用域（所有 `fresh` 调用方）不一致，测试和自检都按说明的作用域进行。
- 没有对照 Spec 的权威来源条款做反向核对；发现靠的是同日的架构只读审阅，而不是门禁。

## 5. 举一反三

- 下次给共享函数加缓存或复用时，必须先列出全部调用方并逐个说明它在复用下是否仍正确；只服务于某个窗口的优化，用显式参数或独立函数限定作用域，不改共享默认行为。
- 任何以文件 stat（size、mtime、ctime、inode）作为「未变」判据的复用，都要先核对 Spec 是否允许；涉及语义目录、授权或策略的，默认按内容摘要或发布证明判定。
- 复用类测试必须包含反例：「内容变化但判据不变」时不得复用。
- 指纹必须在读取／构建之前取，并在构建之后复核；只在之后取会把构建期间的改写吞掉。

## 6. 后续动作

| 动作 | 状态 | 说明 |
|---|---|---|
| 回退复用分支，保留流式摘要，补反例回归测试 | 完成 | `6d4df3de` |
| 本机 OrbStack demo 重建与 Day-0（授权写必做子集、同长度改写判别、纯 MCP 主路径） | 完成 | MCP 兼容套件未运行 |
| 需求池 REQ-0173 行补记事故修复 | 未开 | 等 `docs/backlog/README.md` 上的并行改动提交后再补 |
| `enabled-tables.ts:477-493` 的 `schemaDirDigest` 同样按 `name:mtimeMs:size` 判定复用（60 秒 TTL） | 未开 | 同类风险，影响有上限；登记 ≠ 授权开工 |

## 7. 证据指针

- 回归测试：`webui/server/__tests__/source-map-snapshot.test.ts`。
- Day-0 运行记录（临时目录）：`inbox/demo-upgrade-20261209-114640-d1fix/day0-run-record.md`，其中同长度改写判别结果：基线 `57fcb2b7…` → 对调后 `28f1afa7…` → 对调回 `57fcb2b7…`，三次文件长度均为 7702、mtime 均为 1700000000。
