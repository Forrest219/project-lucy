# 错题：demo `cache_from: project-lucy:demo` 经 DaoCloud HEAD 卡住重建

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-03 |
| 标签 | `ops-delivery` · `gate-gap` |
| 环境 | 本机 Docker Desktop（arm64）；`npm run demo:upgrade:scale` |
| 相关 | `deploy/compose/docker-compose.demo.yml`；[`upgrade-demo-split.sh`](../../scripts/demo/upgrade-demo-split.sh) 已有旁路说明 |
| 状态 | `mitigated` |

## 1. 症状与影响

- `demo:upgrade`／`demo:upgrade:scale` 长时间停在 `importing cache manifest from project-lucy:demo`，或报 DaoCloud `403 Forbidden` 后像卡死。
- Day-0／让最新代码生效被阻塞；旁路曾误用错误 compose project／弄坏 `access.yaml`。

## 2. 复现要点

1. `deploy/compose/docker-compose.demo.yml` 含 `cache_from: [project-lucy:demo]`。
2. Desktop 配置了 docker.io → DaoCloud（或同类）镜像站。
3. `docker compose … build lucy`：BuildKit 对无命名空间的本地标签走 registry `HEAD`。

## 3. 根因

`cache_from` 的镜像名被当成 **registry cache importer**，不是「只用本机已有 tag」。经镜像站探测 `library/project-lucy:demo` → 403／挂起。BuildKit 本地层缓存本可复用，不必靠这条 `cache_from`。

叠加：`/var/run/docker.sock` 指到他人账户时 `BUILDX_BUILDER=default` 权限失败；`-f` 多次传入时旧逻辑会丢掉先传入的 compose 文件。

## 4. 为何漏检

- 注释写「Missing image is ignored」，未覆盖「镜像站 403／慢 HEAD」。
- 单测曾**要求**存在 `cache_from: project-lucy:demo`，把错误写法锁死成门禁。
- split 升级脚本已绕开，主路径 `demo:upgrade` 未对齐。

## 5. 举一反三

1. demo／本机 compose **禁止**对 `project-lucy:demo`（及同类仅本地 tag）写 `cache_from`。
2. 依赖层复用：BuildKit local cache + lockfile；不要用会触发远程 HEAD 的 `cache_from`「加速」。
3. 改 demo 构建缓存策略时，单测应 **forbid** 危险写法，而不是 require 它。
4. `upgrade-lucy.sh` 多 `-f`：仅第一次替换默认文件列表，之后追加。
5. 默认 docker.sock 不可达时，回退 `DOCKER_HOST=unix://$HOME/.docker/run/docker.sock`。

## 6. 后续动作

| 动作 | 状态 | 说明 |
|---|---|---|
| 去掉 demo `cache_from`；单测改为 forbid | 完成 | 本条落地 |
| upgrade 脚本：`-f` 追加 + DOCKER_HOST 回退 | 完成 | 本条落地 |
| DEVELOPMENT／cursor 规则同步 | 完成 | 本条落地 |

## 7. 证据指针

- 构建日志：`importing cache manifest` → `docker.m.daocloud.io/.../project-lucy/manifests/demo` 403
- Day-0 旁路记录：`docs/qa/uat/suites/control-data-plane-decoupling/runs/2026-12-03-cursor-batch0-demo-day0.md`
