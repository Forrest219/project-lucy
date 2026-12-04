# T10K cases

水位数字唯一引用 [`scale-baseline.md` §1.4](../../scale-baseline.md)／[Spec §2](../../../../specs/lucy-20261204-target-10k-scale-baseline-spec.md)；本表不复制第二套下限。

| ID | 对应 SC | 步骤摘要 | 通过条件 |
|---|---|---|---|
| T10K-R0 | — | 容器 healthy；可执行 `check-uat-scale-baseline.mjs`；记录 CPU／内存上限 | 栈可用；`docker inspect` 可取 HostConfig；门禁档 ≤2C／4Gi 有记账 |
| T10K-01 | SC-01 | 未知 `--profile`（如 `target-10k-typo`） | 非零退出；文案列出合法 profile（含实施后的 `target-10k`） |
| T10K-02 | SC-04 | 栈仅达 `target-3m`（或更低）时跑 `check --profile target-10k` | **必须**非零；打印发现／启用／宽 Role 缺口 |
| T10K-03 | SC-02／SC-03 | `ensure --profile target-10k`（或 npm 等价）首跑 | 退出 0；发现 ≥10k；启用 ≥8k；宽 Role 显式 ≥5k |
| T10K-04 | SC-01／SC-03 | 首跑后 `check --profile target-10k` | 退出 0；EXPECTED／ACTUAL 三项硬门槛均 PASS |
| T10K-05 | SC-02 | 无 `--force` 再跑 ensure | 跳过或快速路径；check 仍 0；marker `profile=target-10k` |
| T10K-06 | SC-02／SC-05 | `--force` 重灌后 check；核对资源记账 | check 0；跑次元数据含 2C／4Gi 证据 |
| T10K-07 | —（可选） | 摸高档 4C／8Gi 造数对照 | 仅观测／归档耗时；**不得**单独作为门禁 PASS 依据；缺跑记 SKIPPED |
