# REQ-0316 · SQLite 读查询 IPC 竞态修复

2026-12-27，独立修复基于 main `efbd44c94`，运行提交 `148f4f17037bc9e3e2d4810ae0c9baef12be1d6b`，arm64 本地 Compose 镜像 `sha256:d8d60e6d4bc7ab260a6e4c0f211e3d7354227f98e6c9e41dd78a7174e3fbc856`，KTX 0.16.0。验证范围限于镜像连接器，未签整套 UAT。另见 [#260 的集成工作](https://github.com/Forrest219/project-lucy/pull/260)，其中实压换代尚未闭合。

## 故障与边界

SQLite 子进程正常结束时，父进程可能在 message 前收到 exit(0, null)。原连接器立即终结 Promise，吞掉迟到的行或 SQL 错误。Lucy 代理拿到错误时已丢失消息，重发会引入重复执行。镜像仅在正常退出且尚未结算时改为等 close 再报告缺消息。保持异常退出、取消、超时和首次结算语义。版本、锚点和标记异常均中止构建。补丁只改镜像内安装件。上游 [Issue #393](https://github.com/Kaelio/ktx/issues/393)、[PR #394](https://github.com/Kaelio/ktx/pull/394) 合入并随依赖升级后，复验并移除补丁。

## 同镜像单文件对照

[隔离容器](proof.yml)断网，只读根目录，2 CPU / 4 GiB。旧镜像被回收，改用相同候选镜像，[对照组](original.yml)只读挂入与旧镜像摘要一致的未修补 connector.js。用 [真实 SQLite](ktx-proof.mjs) 建六行表，普通查询一次后六路各八笔计数。测试专用 [父进程钩子](order.cjs) 将第 2、10、18、26、34、42 个子进程的消息留至 exit 后交付，不生成行数据。每笔只派发一次，普通查询另计，49 个子进程。

| 连接器 | 主动延后 | 实际正常退出先到 | 返回 6 | 缺消息错误 |
|---|---:|---:|---:|---:|
| [原版](before.json) | 6 | 6 | 42/48 | 6 |
| [补丁](after.json) | 6 | 7 | 48/48 | 0 |

[首次原版](before-first.json) 40/48，含两次自然乱序。随后本机 Bash 空数组导致启动候选前中断，修正启动参数后两组整轮重跑，未覆盖首次记录。另以 [事件回放](replay.mjs) 核对 [原版](before-replay.json) 和 [补丁](after-replay.json)，八组里仅两项变化，正常退出后仍可返回 6 或 fixture error。无消息关闭、非零退出、信号和取消均仍失败。上游类型检查、SQLite 21 项及两文件 Biome 通过。独立 Lucy 工作树执行根测试登记与 patch-ktx 系列 23/23。

## 复核

在此目录执行 `shasum -a 256 -c SHA256SUMS`。复跑需本机测试镜像及原版 0.16.0，设置 TEST_IMAGE 为本地镜像标签，KTX_ORIGINAL_ROOT 指向包含 node_modules 的原版安装目录。先核对原文件 SHA-256 与 before.json 一致。每组结束执行 down，保留失败结果。

```bash
set -eu
for arm in before after; do
  set -- -f proof.yml
  if [ "$arm" = before ]; then set -- "$@" -f original.yml; fi
  stack() { docker compose -p lucy-uat-req0316-ipc-proof "$@"; }
  stack "$@" run --rm --no-deps -T proof /proof/replay.mjs /usr/local/lib/node_modules/@kaelio/ktx
  stack "$@" run --rm --no-deps -T proof /proof/ktx-proof.mjs "$arm"
  stack "$@" down
done
```
