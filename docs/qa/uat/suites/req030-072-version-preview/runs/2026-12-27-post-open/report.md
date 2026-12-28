# REQ-030-072 一期开线后复验记录

2026-12-27 · `docs/req030-072-spec-sync-20261227` · 主干 `b352f3be7c9f12ee522d8b5e0d7530ec00d8aab4` · **PASS WITH FINDINGS** · [用例](../../cases.md) · [夹具](../../fixtures.md) · [隔离验收](../2026-12-27-preview/report.md) · [接口与问数回执](api-mcp-probe.json) · [安装核对](install-verify-b.json)

## 取证范围

真实仓库现行 `VERSION=0.45.0`。本跑次用开线后主干提交重建日常镜像，不把 [隔离跑次](../2026-12-27-preview/report.md) 的模拟提交当作现行安装源。本机 linux/arm64、lean，容器限额 2C/4Gi。Compose 项目绑定回环地址，独立卷。未推真实仓库，未打标签，未发布。

| 代号 | 镜像 | 镜像 ID | 身份 |
|---|---|---|---|
| A | `project-lucy:req030072-old-eb00` | `sha256:b362b8cc98b7fae38c275a3e28a5bfa1b9b4f9e17ffb1143514ab55b7c6a36c4` | 真旧 `0.44.2` / `eb00bfe3b262aa063791fc5d0e478f2e08c71203`，无阶段键 |
| B | `project-lucy:req030072-b352` | `sha256:ce05294cc3483e636afd1b96e17a430c0f91fbb66a15e507b0c0c0dde1fe4c49` | `0.45.0 Preview` / `b352f3be7c9f12ee522d8b5e0d7530ec00d8aab4` / dirty false |
| C | `project-lucy:req030072-95ec` | `sha256:f8db85c48cd74ba97f658f26edfe9708d16994816158bb45b332d091e7cfbd54` | `0.45.0 Preview` / `95ec641b4321e764f6bf14942f43234fcaf636bc` |
| dirty | `project-lucy:req030072-dirty` | `sha256:4c9c56fd23d1d47d7f556ba9a465957a356a44ba348c9890cab2ecc4383c86e7` | 同号 Preview，`gitDirty=true` |

项目与端口：A `lucy030072a` 55472/58072，B `lucy030072b` 55473/58073，C `lucy030072c` 55474/58074，split `lucy030072s` 55475/58075，回退 `lucy030072r` 55476/58076，dirty `lucy030072d` 55477/58077。B 回执见 [build-receipt-b.json](build-receipt-b.json)。

## 用例结果

| 编号 | 目标与实测 | 限制与复验 |
|---|---|---|
| PV-01 | 干净 clone `lint:version` 通过。`lint:version-target` 手动调度通过。`lint:version:test` 47/47，`lint:version-target:test` 37/37。首次假失败因环境泄漏 `LUCY_RELEASE_CHANNEL=preview`，清环境后复测通过 | 真实保护分支未切换 |
| PV-02 | 从待开线 `2e89cb9e7` dry-run 无写，补丁 SHA-256 `9ffedd14f0b7728f726e3465b576eed13e5c92d9df9264ff743f7818739b0b38`，28 文件。重复生成 reused=true、wrote=false。应用后 `--verify-applied` zeroDiff=true。已开线树拒绝再开。干净树 `release:plan 0.45.0` 按预期 BLOCKED：开发中、预览标记、缺 notes、缺批准 | 合法批准与过期、撤销仍以隔离单测为主 |
| PV-03 | 开线工具复跑与已开线拒绝已在本轮复测。并发、损坏、部分应用与基线前移沿用隔离单测 | 未在真实冻结窗口注入故障 |
| PV-04 | N `b352` 源为 `0.45.0` / preview / clean。产品 N−1 `eb00` 源为 `0.44.2` / clean。H3 默认 N−1 `3c4d06719` 无 `VERSION`，按旧格式记 unknown。demo、split（`LUCY_SPLIT_RUNTIME=1`）均显示 `0.45.0 Preview` / `b352`。C 与 dirty 热缓存换 SHA、换 dirty 后身份刷新。UID 10001 无法追加、删除或替换 `/usr/share/lucy/build/` 下身份文件。`gate:k8s-static` 通过 | 本机无 `kind`，真集群 H3 NOT RUN。状态采集失败会拒绝构建 |
| PV-05 | B、C 同号不同 SHA。dirty API `gitDirty=true`，前台不展示 dirty。[dirty 页](dirty-direct.png)。B 伪造 `LUCY_VERSION=9.9.9` 等环境后身份不变，日志记录 `env_product_version_conflict,env_release_channel_conflict`。[伪造前](b-before-env.json) | 端口互不串用 |
| PV-06 | A/B/C 双接口同值。20 并发 0 error / 0 mismatch。A 最大 version 17.75 ms / health 7.75 ms；B 14.21 / 12.12 ms；C 21.11 / 18.43 ms。公开键无内部泄露。`candidateVersion` 为 null | 旧客户端可读数字键 |
| PV-07 | 缺 BUILD_INFO 时 unknown + `build_info_missing` 仍启动。损坏 JSON 为 unknown + `build_info_invalid`。缺 VERSION 回退 BUILD_INFO 数字 + `version_missing`。双缺拒绝启动。旧 A 可运行。[A 核对](install-verify-a.json) | 损坏案使用本任务一次性镜像 |
| PV-08 | B 前台 `0.45.0` 与 Preview 相邻，短码 `b352f3be7c9f`，复制 40 位匹配，`translate=no`。[直接访问](b-direct.png) · [菜单进入](b-nav.png)。真旧 A 自带旧前台只显示 `0.44.2`。[旧版](a-direct.png)。新前台拦截旧接口显示「阶段未记录」 | 旧 UI 无「阶段未记录」文案 |
| PV-09 | 浏览器拦截：慢 1800 ms 显示加载且无旧身份，[加载](b-slow.png)，恢复 1821.6 ms；503 显示错误与重试、无复制，[失败](b-fail.png)，21.7 ms；空响应「未取得版本」，[空](b-empty.png)；冲突「版本信息不一致」且无 Preview，[冲突](b-conflict.png)；旧接口「阶段未记录」，[旧接口](b-legacy.png)；复制失败「复制失败，请重试」，[复制失败](b-copy-fail.png)；恢复后仅当前身份可用，[恢复](b-after-retry.png) | 故障只在浏览器注入 |
| PV-10 | `release-admission.test.mjs` 11/11，`customer-release-workflow.test.mjs` 27/27，`upgrade-lucy.test.mjs` 35/35。预览切版预检阻断 | 未在真实仓库登录、推送或发版 |
| PV-11 | A/B/C 纯 MCP `lucy_query` 区域销售额对上基线。匿名 GET 200、POST 405、相似路径 404、匿名 tokens 401、livez/readyz 200。owner 与 operator 可登录并读版本接口 | WebUI 管理角色仅 owner/operator；无权边界以匿名管理接口 401 核对 |
| PV-12 | 独立项目 R：`0.44.2` `eb00` → `0.45.0 Preview` `b352` → 回切 `0.44.2` `eb00`。原 A 实例始终不变。卷复用。回退后 MCP 仍命中 Central South。错装 C 对 B 容器报 `container_image_mismatch` 等，[错装](install-verify-mismatch.json)。停容器后核对失败：`container_not_running`，[停容器](install-verify-skip-health.json) | 回退用独立 Compose 项目切镜像，未再跑完整 `upgrade-lucy.sh` |

## 前台与业务计时

Chrome 1440×900 前台。页面计时至身份可操作或错误可读。API 列为同窗 `/api/health`。独立 `/api/version` 另测，不给页面新增请求。直接刷新 primaryReady 20.6 ms，health 4.1 ms，独立 version 2.7 ms。菜单进入 primaryReady 23 ms，health 7.3 ms，version 5.1 ms。本轮恢复后 primaryReady 26.1 ms，health 6.4 ms，version 9.1 ms。dirty 直接刷新 20.6 ms，health 2.6 ms，独立 version 4.2 ms。旧版 A 直接刷新 18.7 ms，同窗接口 3.2 ms，独立 version 38.5 ms。

| WebUI 证据 | 前台 | 页面实测 | API 实测 |
|---|---|---|---|
| 旧版直接访问 | 前台 | 18.7 ms | 3.2 ms |
| 新版直接访问 | 前台 | 20.6 ms | 4.1 ms |
| 系统设置进入 | 前台 | 23 ms | 7.3 ms |
| 本地修改 | 前台 | 20.6 ms | 2.6 ms |
| 模拟加载 | 前台 | 1821.6 ms | 1800 ms |
| 模拟 503 | 前台 | 21.7 ms | 4.6 ms |
| 模拟空响应 | 前台 | 22.8 ms | 22.8 ms |
| 模拟版本冲突 | 前台 | 22.8 ms | 22.8 ms |
| 模拟旧接口 | 前台 | 23.5 ms | 23.5 ms |
| 重试恢复 | 前台 | 26.1 ms | 6.4 ms |

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 20.6 ms | 4.1 ms |
| WebUI 证据 | 前台 | 23 ms | 7.3 ms |
| WebUI 证据 | 前台 | 26.1 ms | 6.4 ms |

空响应、冲突和旧接口由浏览器拦截返回，页面就绪时间含拦截处理，故 API 列与页面列同值。

| MCP 计时 | 场景 | 对照耗时 | 候选耗时 |
|---|---|---|---|
| 纯 MCP | lucy_query 按区域汇总销售额，各 1 次 | 1791.13 ms | 1945.98 ms |
| 纯 MCP | 同题第二开线提交 C，各 1 次 | 1791.13 ms | 1639.97 ms |

四行对照为 Central South 363958.9831、East 550670.8159、Northeast 302200.0925、Southwest 242646.2038。未改动问数执行链，维持 mip.exempt。

## 保留 Finding

- F-01 本机无 `kind`，H3 真集群升级 NOT RUN。已核 N/N−1 源采集与 `gate:k8s-static`。
- F-02 真实仓库保护分支、审批变量和发布写路径未执行。套件要求不推真实仓库。
- F-03 远端 CI 流水线 NOT RUN。
- F-04 PV-03 真实冻结窗口未注入，恢复路径以隔离单测为主。
- F-05 开线后回退以独立 Compose 项目切镜像完成，未再跑完整 `upgrade-lucy.sh`。升级脚本单测 35/35。

本判定只覆盖一期开线与 Preview 功能合同。不验收 REQ-0332，不代表已发布或可上线。

## 清理

本任务 Compose 项目 `lucy030072a`、`lucy030072b`、`lucy030072r`、`lucy030072d` 已 `down`，容器和网络已删除。保留 named volume `lucy030072a_lucy-demo-data`、`lucy030072b_lucy-demo-data`、`lucy030072c_lucy-demo-data`、`lucy030072d_lucy-demo-data`、`lucy030072r_lucy-demo-data`、`lucy030072s_lucy-demo-data`。C 与 split 项目此前已 down。未清理其他项目或共享构建缓存。本机当时无 `project-lucy:demo` 与 `project-lucy:debug-main`，本任务未创建或删除这两个保留标签。
