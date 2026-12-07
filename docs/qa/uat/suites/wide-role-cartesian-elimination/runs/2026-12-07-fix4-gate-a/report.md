# REQ-0172 fix4 Gate A 候选复验

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-07 |
| 套件 | UAT-SUITE-WIDE-ROLE-CARTESIAN |
| 候选源码 | `fba27875a76ac574c6c9ebff2b319d39ce382e72`，从 `61126d37` 叠加 fix4 六个提交，干净工作树 |
| 授权 | 委托人确认 D1／D2，以该基线在独立 Docker `target-3m` 复验 Gate A 后推进 WRC |
| 环境 | 独立 Compose `lucy-wrc-fix4`，新卷与独立 MySQL，Lucy 配额 2 CPU／4 GiB |
| 分项结论 | WRC-R0 通过。**Gate A FAIL**，宽角色操作有请求丢失，WRC-03 未放行。测试台套件维持 FAIL |

## 候选审查与构建

- fix4 源提交区间为 `d1d12d01..a4fcbcb6`。`2c3f319a` 与主线已存在的 Manifest 共享解析冲突，保留主线运行实现并纳入该提交的回归测试。[候选提交](evidence/candidate-commits.txt)
- Typecheck 通过，等价测试 11 文件／76 用例通过。fix4 定向首跑 62/63，只有控制面写活动测试超过默认 5 秒。单独以 20 秒超时复跑该文件，4/4 通过。[等价测试](evidence/equivalence.log) · [定向首跑](evidence/fix4-tests.log) · [超时复跑](evidence/heavy-write-retest.log)
- Docker 构建的官方 PyPI 下载超时。后续使用本地重打包的基础镜像、相同锁文件的缓存安装层并将 DuckDB 兼容补丁顺延至构建后段。最终复制候选完整 `package.json` 后构建 WebUI，Vite 与压缩步骤完成。镜像最终完成导出，摘要 `sha256:de07d0842335fcb9fa9eaada49c3b0f514deb9faf1db2e64f59316c242a49315`，镜像内 `BUILD_REVISION` 与干净候选一致。[镜像身份](evidence/candidate-image.txt) · [构建尾部](evidence/build-tail.log)

## 初始夹具阻塞与恢复

1. 独立 MySQL 首次启动曾健康，随后 `OOMKilled=true`、退出 137。用于灌数的独立 legacy Lucy 未达到 `readyz`，灌数脚本确认数据库不在运行后退出。
2. 仅重启本跑次的 MySQL，约 48 秒后再次 `OOMKilled=true`、退出 137。Docker VM 可见 5 CPU、约 7.75 GiB，总内存同时供多个运行中的 Compose 项目使用。相关数据见 [Docker 预检](evidence/docker-preflight.txt)、[数据库事件](evidence/db-events.txt) 与 [灌数日志](evidence/seed.log)。
3. 完整 `target-3m` 和 WAL 权威夹具未建成。保留本跑次的独立卷，停止 legacy 预备容器以释放内存。随后等内存压力回落，并改用空闲端口重启隔离项目。完整灌数通过，使用候选容器单次迁移，开启 split WAL 后复核 224 角色／560 Agent／1680 凭据、2,800 表宽 Role、200 张共享谓词表和 20 个引用 Agent。target-3m 水位脚本退出 0，未运行的 Hive 附加项目遵循套件现有口径单列。前置样本见 [WAL 和规模预检](evidence/scale-and-wal-preflight.txt)。

## Gate A 实测

| 分项 | 实测 | 判定 |
|---|---|---|
| 5 次冷启动 | 5/5 就绪，11–40 秒。进程树峰值 576.7–608.4 MiB | 通过，零替换 |
| 切至小 Role 的首个写入 | 0/1，在 40.530 秒无 HTTP 响应 | 失败 |
| 宽 Role 预览 | 2/3 HTTP 200，成功样本 4.482／7.141 秒 | 1 次无 HTTP 响应 |
| 宽绑定 | 8/10 HTTP 200 | 2 次无 HTTP 响应 |
| 收窄解绑 | 8/10 HTTP 200 | 2 次无 HTTP 响应 |
| 写入循环 RSS 与监督器 | 进程树采样峰值 570.6 MiB，零 `budget_rss_replace`，2 次 `probe-stall` 触发替换 | 请求连续性失败 |
| 恢复后纯 MCP | 权威绑定为小 Role。MCP 初始化 200，目录 20 张表，获权表 `t_00001` 查询成功，宽角色独有表 `t_00021` 返回 `table_forbidden` | 正反对照通过 |

- 12:01:27.196（UTC+8），监督器在首笔写入窗口内记录控制面 `child_replace`，原因为 `probe-stall`。该步的脚本标签为 `noop`，夹具起始绑定为生成角色，本步实际切到小 Role。下一次预览在控制面恢复前发出，同样无 HTTP 响应。
- 12:13:08.767（UTC+8），第 9 次宽绑定窗口内再现同类替换，后续 3 个请求亦无 HTTP 响应。两次失效窗口内的进程树采样峰值分别为 298.3、300.9 MiB。根因定位仍需关联探活、事件循环与提交窗。
- Gate A 硬门包含无请求丢失，本轮 `ops=1`。纯 MCP 探针在恢复后执行（`probe=0`）。参考 [摘要](evidence/summary.json)、[请求与 RSS 对时](evidence/gate/write-timeline.tsv)、[替换事件](evidence/gate/supervisor-replacements.ndjson) 和 [MCP 原始结果](evidence/gate/mcp.json)。

## WRC-03 两道硬门

| 硬门 | 本轮状态 |
|---|---|
| 200 表 × 20 Agent 暖预览 P95 ≤ 1,500 ms | 按委托人确认的顺序，Gate A FAIL，本轮未运行。需至少 40 个有效样本，记录错误和超时 |
| 快确认锁内整段 P95 ≤ 100 ms | 按委托人确认的顺序，本轮未运行。源码核对确认普通预览入口虽能签发 `previewProof`，却未传入服务端 `authorityProof` 或 `authorityMint`，提交将走严格复算。须取得套件要求的真实权威夹具与覆盖基线复核到 RACS 的计时后测量。本轮无快确认时延样本 |

快确认源码入口见 [预览凭据签发](../../../../../../../webui/server/admin/row-policy-routes.ts#L239) 与 [快确认分支](../../../../../../../webui/server/proxy/row-policy-preview.ts#L2044)。
