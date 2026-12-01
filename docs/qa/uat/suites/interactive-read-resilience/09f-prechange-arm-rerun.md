# UAT-READ-RES-09-F 改前臂重跑计划与夹具指针

| 元数据 | 内容 |
|---|---|
| 文档名称 | 09-F 改前臂重跑计划（`f5e4b14d` 同口径） |
| 文档类型 | Other（UAT 夹具／重跑指针；≠ 跑次证据） |
| 版本 | v1.0 |
| 撰写日期 | 2026-11-29（Asia/Shanghai） |
| 撰写 | 096-x0-fix 席（Composer） |
| 授权 | [`2026-11-29-c-d-scale-uat-authorization.md`](../../../reviews/2026-11-29-c-d-scale-uat-authorization.md) D3-A |
| 触发 | ~~原 `inbox/p175-pressure-f5e4b14d/` 已缺失~~（**更正 2026-12-01**：经实测该目录在仓库中存在，含 75 项、`SHA256SUMS` 校验 21/21 通过，其中 `t2-environment.json` 确认改前口径 `gitSha=f5e4b14d`／`gitDirty=false`／KTX 0.16.0；更正依据见 [x6-readiness-precheck-2026-12-01.md](x6-readiness-precheck-2026-12-01.md)）；X2 报告仅保留跑次正文归因，**不能**代替 09-F 改前臂分母 |
| 效力 | 正式登记「改前臂须重跑」；本席**未**占用 C103 高压窗重跑混压 |

## 1. 状态

| 项 | 状态 |
|---|---|
| 原始 inbox 账本 | ~~缺失~~（**更正 2026-12-01**：`inbox/p175-pressure-f5e4b14d/` 已实测在仓库，75 项、SHA256 21/21 校验通过，可作历史夹具指针；依据 [x6-readiness-precheck-2026-12-01.md](x6-readiness-precheck-2026-12-01.md)） |
| 跑次正文（历史） | [`runs/2026-11-24-codex-f5e4b14d-pressure.md`](runs/2026-11-24-codex-f5e4b14d-pressure.md) — 可作根因／口径参考，**不可**作 09-F 改前臂现证 |
| X2 归因 | [`2026-11-29-p175-x2-root-cause-single-variable.md`](../../../reviews/2026-11-29-p175-x2-root-cause-single-variable.md) — 已入库；≠ 改前臂重跑 |
| 本席改前臂重跑 | **未执行**（避让 C103 高压窗；授权要求 096-uat 独占混压窗） |
| 09-F 改前臂 | **BLOCKED until rerun** |

## 2. 改前候选冻结指针

| 字段 | 值 |
|---|---|
| Git SHA | `f5e4b14dd2bdaa5fdd381bc519d4b71b1af61a81`（`gitDirty=false`） |
| 镜像 digest | `sha256:e748fe2f3c5b0f2d52e4c1670820bdaf4cff87f3ed1f8ab4d48879bec58de018` |
| KTX | `0.16.0`（与历史跑次一致；若镜像源不可用须在重跑记录注明等价重建） |
| 规模档 | 与 cases `09-C`／历史 T2 同口径：约 500 Agent、200 角色、≥1,403 Source、百万级审计、2 CPU／2 GiB、独立 Lucy 卷 |
| 宿主隔离 | 前台 Chrome 与压测／诊断**不得**默认共宿争用（历史跑次已自陈共宿；重跑须隔离） |

## 3. BLOCKED 条件（096-uat 开跑前）

下列任一未满足则 09-F 改前臂保持 `BLOCKED`，不得主张「负载有判别力」：

1. 重建或拉取上表改前镜像（digest 核对）；
2. 规模预检通过（`uat:scale-baseline` 或等价 ensure，与正式 09 同档）；
3. 按 §4 命令完成改前臂，并产出可引用的 `inbox/` 账本目录（建议名 `inbox/p175-pressure-f5e4b14d-rerun-<YYYYMMDD>/`）与 `runs/` 跑次页；
4. 改前臂须复现 **A 类 503**（展示读／混压窗口）；若改前臂 A 类 503 也为 0，整窗标 `BLOCKED`（未辨别），不得用「候选也绿」过关。

## 4. 重跑命令（给 096-uat；本席未执行）

> 具体脚本名以仓库当时 `package.json`／Plan 增量压力草案为准；下列为历史口径入口摘要，096-uat 开跑前须对照 Plan「2026-11-24 增量压力验证草案」与 `cases.md` 09-F 核对一次。

```bash
# 0) 确认高压窗空闲（096-uat 独占；勿与 C103 MCPHA-03 高压同窗）
# 1) 检出／构建改前候选并核对 digest
git rev-parse f5e4b14dd2bdaa5fdd381bc519d4b71b1af61a81
# 使用历史 arm64 镜像 digest，或按 checklist 等价重建后写入跑次

# 2) 独立卷 + 规模档（勿污染本机 demo 55176 日常态）
# 参考历史：p175pressure-f5e4b14d 独立 Lucy 卷；合成 MySQL 只读沙箱
npm run uat:scale-baseline:ensure   # 或套件规定的规模 ensure

# 3) 按 09-F／09-C 同构负载跑改前臂（T2 混压口径）
# — 独立目录突发、握手与取消、每 5 s 真实问数、展示读探针
# — 前台按冻结 X0 矩阵逐格采样；API 探针按 cases 频率
# 证据落盘：
mkdir -p inbox/p175-pressure-f5e4b14d-rerun-$(date +%Y%m%d)
# 跑次页写入 docs/qa/uat/suites/interactive-read-resilience/runs/

# 4) 判定：改前臂须见 A 类 503；然后才跑关闭降级臂／降级开启臂
```

## 5. 与 X0／096-uat 的关系

- X0 分母封存**不依赖**改前臂 inbox 存在；09-F **依赖**本计划执行后的新账本。
- 096-uat 建议顺序：冻结矩阵 → 09-A → 09-B → **本计划改前臂** → 关闭降级臂 → 降级开启臂／09-C → 09-D。
- 本文件 ≠ UAT PASS；≠ 可上线。
