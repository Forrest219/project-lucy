# 2026-12-14 HWS-02 三路重叠写（PASS）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **HWS-02 PASS（2 笔 200 + 第 3 笔 409 ACCESS_WRITE_BUSY + 重试 200）** |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 补丁 | REQ-0260 角色级 confirmation digest（工作树 `f78d77a1`／`658bbe00`，docker cp 载入） |
| 环境 | `lucy-w1a-scale`；`target-3m`；split＋WAL；**2C／4Gi**；`LUCY_PUBLISH_MAX_WAITERS=1` |
| 驱动 | [`inbox/uat-0143-0202-20261213/hws02-overlap.mjs`](../../../../../../inbox/uat-0143-0202-20261213/hws02-overlap.mjs)（2026-12-14 修正判据） |
| 原始证据 | [`inbox/uat-0143-0202-20261213/hws02/report.json`](../../../../../../inbox/uat-0143-0202-20261213/hws02/report.json) |
| 前序跑次 | [2026-12-13 HWS-02 FAIL](2026-12-13-codex-hws02-overlap.md) |

## 结论

**PASS**：SC-02 三个判据全部达成。

| 判据 | 实测 | 判定 |
|---|---|---|
| 2 笔重叠角色写经有界排队均 200 | `uat_role_wide_3k` 200／8,510ms、`_b` 200／11,949ms | **PASS** |
| 第 3 笔超队写立即 409 `ACCESS_WRITE_BUSY` | `_c` 409／4,255ms，`detail={admitted:false,retryAfterSeconds:5,holder:null}` | **PASS** |
| 槽释放后重试 200 | `_c` retry 200 | **PASS** |
| 容器 `OOMKilled=false`、`ktx-daemon` 零重启 | `OOMKilled=false`、`ktxSame=true` | **PASS** |

## 修复（REQ-0260 缺陷 B）

1. `verifyRowPolicyPreviewConfirmation` 第 1 步的全局 `baseAccessVersion` 硬比较降级为诊断。
2. 第 4 步的全局 `basePolicyVersion` 比较降级为诊断。
3. `candidateDigest` 从「整份 access 配置」改为「本角色 candidate」，并发写不再使无关角色的 confirmation 失效。
4. `compileInputsDigest` / `impactDigest` 的严格重算仍是安全栅栏（`compile_inputs_changed` / `impact_changed` / `candidate_mismatch` 的拒绝路径由既有用例覆盖）。
5. `LUCY_PUBLISH_MAX_WAITERS=1`：只有最终 PATCH 占 publish fence 等待位（`dryRun` 提前返回、`preview-row-policy` 不调 coordinator），1 个 waiter = 1 执行 + 1 等待 = 2 笔有界排队，第 3 笔立即 409。

## 测法修正

前序驱动脚本硬编码「第 3 笔（`_c`）必须 409」。3 笔 PATCH 的到达顺序由各自 `dryRun + preview` 耗时决定，不可预测；SC-02 的「第 3 笔**超队**写」是**逻辑**概念（超过队列容量），不是特定请求。修正为「恰好 1 笔 409 `ACCESS_WRITE_BUSY`，其余 2 笔 200，超队笔重试 200」。

## GAP

- 未做 Tier 2 阶梯并发（C20→C35→C50）与吞吐保有率。
- 未做 `batch_import`、legacy／RACS、Role／Agent 创建及复制、429 对照。
- 本跑次使用 `s5-clean` 镜像 + `docker cp` 补丁；正式候选需第 4 次镜像重建固化。

## 备注

- 不改变 HWS-01／HWS-03 的既有判定。
- 不主张整套 HWS PASS，也不主张可上线。
