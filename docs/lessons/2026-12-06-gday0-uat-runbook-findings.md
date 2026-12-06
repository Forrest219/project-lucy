# 错题：WAL 权威栈 UAT 灌数四陷阱——seed 误写主栈、circuit 状态回写、迁移门闩顺序、buildx 离线 digest

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-06 |
| 标签 | `ops-delivery` `gate-gap` `sev-med` |
| 环境 | 本机 Docker（`lucy-gday0` WAL 权威候选；`compose-lucy-1` 主 demo 栈；lucy-v0.40@750f43bc） |
| 相关 | [G-DAY0 跑次](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-06-gday0-final/report.md) · [收口执行 Plan](../plans/lucy-20261206-g-suite-closure-execution-plan.md) |
| 状态 | `mitigated`（主栈造数已清理；脚本修正建议未授权，属登记） |

## 1. 症状与影响

- `seed-scale-audit-rows.mjs` 未传 `UAT_LUCY_CONTAINER` 时默认灌 `compose-lucy-1` 主 demo 栈：1,000,507 行审计造数＋74,818 来源行＋760M VACUUM 备份进入主栈（总量 833M）。
- fresh WAL 候选栈三子进程起不来的两条隐藏路径：①未先跑 `stage-access-wal`（`.lucy-access` 缺失，runProxy ENOENT）；②失败重试触发 supervisor circuit OPEN 且**状态持久化**，`docker restart` 后从 `<ipcDir>/supervisor/*.state.json` 恢复继续不 spawn。
- `stage-access-wal` 是一次性门闩：seed 后改 legacy access.yaml 再迁移报 `completed_for_different_source`，回写顺序必须「先灌 legacy → 再迁移」。
- buildx 遇 `registry-1.docker.io` EOF 时即使 daemon 有 mirror、本机有镜像缓存也持续失败；本地 `registry:2` 重打包后 manifest digest 变更，与 Dockerfile pin digest 不一致。

## 2. 复现要点

- 误写：`node scripts/uat/seed-scale-audit-rows.mjs` 不带 `UAT_LUCY_CONTAINER`／`LUCY_DEMO_WEBUI_HOST_PORT`，直接 `docker exec compose-lucy-1`。
- circuit：`docker restart` 不清 `<data>/.ktx-ui/supervisor/*.state.json`；须 `docker stop` → 删文件 → `docker start`。
- 门闩：`stage-access-wal` 二次执行且 sourceDigest 变化 → `{"status":"conflict","reason":"completed_for_different_source"}`。
- buildx：`docker buildx build` HEAD registry EOF；docker pull 同镜像成功。

## 3. 根因

- 脚本默认 `UAT_LUCY_CONTAINER=compose-lucy-1`（无「空值拒绝」护栏）；UAT 多栈并存时默认值即主栈。
- supervisor circuit 以「替换计数＋持久化」设计防崩溃循环，但恢复语义无「人工显式重置」通道。
- 迁移命令语义为「一次性导入」（WAL 成为唯一权威），不再支持 legacy 增量同步——seed 的「stop→写 yaml→start」模式在 WAL 权威下天然回写顺序倒置。
- buildx 的 docker driver 不继承 daemon `registry-mirrors`；digest-pin 基础镜像强制远程 metadata 校验。

## 4. 为何漏检

- seed 系列脚本分散且默认目标为主栈；check 水位脚本只读 legacy access.yaml，**不能**作为 WAL 栈夹具就绪证据——WAL 权威性须另行以 `.lucy-access` 计数复核（本次以 sqlite 直查补上）。
- 无 fresh-WAL 栈启停的运行手册；circuit 持久化恢复顺序此前无人踩。
- 网络受限环境构建路径此前无离线 runbook。

## 5. 举一反三

- **UAT 脚本对写容器名一律显式校验**：无 `UAT_LUCY_CONTAINER` 时拒绝执行（exit 2）而不是默认主栈；同类写库脚本（audit、trace、manifests）同查一遍。
- **WAL 权威栈灌数＝先 legacy 后 stage-wal**：完整 target-3m 夹具必须从 fresh 卷起步、灌完一次性 `stage-access-wal`，严禁迁移后再 docker-cp 改 access.yaml。
- **fresh 栈 start 前备 supervisor state 重置序列**：stop → `rm <ipcDir>/supervisor/*.state.json` → start；否则 circuit 恢复直接不 spawn。
- **离线构建路径**：本机起 `registry:2`（:5001），push 基础镜像，构建显式 `--build-arg TARGETPLATFORM/TARGETARCH/LUCY_GIT_SHA/LUCY_GIT_DIRTY`；Dockerfile ARG 默认值会遮蔽 `--platform` 注入。
- **跑次报告必须记录镜像 digest 重打包差异**：本地 registry 重打包后 manifest digest 变化≠内容变化。

## 6. 后续动作

| 动作 | 状态 | 说明 |
|---|---|---|
| 主栈误灌造数清理（delete＋vacuum） | 完成 | 删 1,000,507＋74,818 行；833M→131M；备份文件已删 |
| seed 脚本「空值拒绝」护栏修正建议 | 未开 | 脚本层修复建议，登记≠授权；随规范统一处理 |

## 7. 证据指针

- G-DAY0 跑次「过程记录／统一验证轨阻塞」节。
- WAL 栈复核：`.lucy-access/access.sqlite` roles=203／agents=500／tokens=1500；legacy access.yaml 203 角色。
