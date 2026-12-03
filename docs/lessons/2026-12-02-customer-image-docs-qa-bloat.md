# 错题：客户 amd64 镜像把 docs/qa UAT 证据打进去导致离线包超 GitHub 2 GiB

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-02 |
| 标签 | `ops-delivery` `gate-gap` `sev-med` |
| 环境 | 本机 Apple Silicon 交叉构建；产品线 0.35.0；候选 `20261202-r1`（未上架）→ 瘦身 `20261202-r2` |
| 相关 | `.dockerignore` 收紧提交 `743a2068`；Release `20261202-r2`／`lucy-k8s-integration-20261202-r2`；Skill [lucy-customer-k8s-delivery](../../.cursor/skills/lucy-customer-k8s-delivery/SKILL.md) |
| 状态 | `mitigated`（dockerignore + 严格验收口径已落；未自动化进封包脚本） |

## 1. 症状与影响

- 按常规流程打出 `lucy-k8s-integration-delivery-20261202-r1.tar.gz` ≈ **2.05 GiB**，GitHub Release 拒绝上传（单资产硬顶 2 GiB）。
- 客户／公共仓无法发布该候选；若强行内部传大包，镜像内仍含大量与运行无关的 UAT 证据。

## 2. 复现要点

1. 未排除 `docs/qa` 时构建 `project-lucy:customer-amd64-…`。
2. 容器内 `du -sh /app/docs` ≈ **711 M**，其中 `/app/docs/qa` ≈ **683 M**。
3. `build-k8s-delivery-package.sh` 打出的外层包超过 2147483648 字节。

## 3. 根因

- Dockerfile 对仓库根 `COPY . .`；`.dockerignore` 原先未把 **过程文档／UAT 证据树** 排除。
- 帮助中心运行时只需 `docs/SYSTEM_HANDBOOK.md` + `docs/user-guide/`（见 `webui/server/help.ts`），其余 docs 对客户镜像无运行价值。

## 4. 为何漏检

- 出包门禁强在 **架构／KTX／K8s 契约／包完整性**，没有 **「客户镜像 docs 体积／帮助白名单」** 预算门禁。
- 首次在 0.35 线打满 `docs/qa` 证据后的包才撞上 GitHub 上限；历史较小包未暴露。

## 5. 举一反三

1. 客户镜像构建前扫一眼 `.dockerignore`：`docs/qa` 等过程树必须排除；帮助白名单必须保留。
2. 外层包预检：`stat`／`wc -c`，≥ 2 GiB **禁止** `gh release upload`；升 `rN` 瘦身重打，不覆盖历史 tag。
3. 瘦身验收不能只看「变小」：禁止树缺席 + user-guide 与仓库一致 + digest／SHA 闭环。
4. 虚胖未上架候选可留本地对照，notes 写明被哪一版取代。
5. Agent 出包走 [lucy-customer-k8s-delivery](../../.cursor/skills/lucy-customer-k8s-delivery/SKILL.md)，勿只背脚本路径忽略体积合同。

## 6. 后续动作

| 动作 | 状态 | 说明 |
|---|---|---|
| 收紧 `.dockerignore` 并重建 `20261202-r2` | 完成 | `/app/docs` ≈ 676 K；包 ≈ 1.07 GiB |
| Agent Skill + 严格验收参考 | 完成 | `.cursor/skills/lucy-customer-k8s-delivery/` |
| 封包脚本增加 docs 体积／白名单自动门禁 | 未开 | 登记 ≠ 授权；需要时另开需求 |

## 7. 证据指针

- 瘦身镜像：`project-lucy:customer-amd64-0.35.0-20261202-743a2068`
- 包 SHA：`0e449f0743e484d13e508130164d2b98b0ba85dd87f8ebf81de1f661c3be8826`
- 验收口径：`.cursor/skills/lucy-customer-k8s-delivery/references/slim-and-verify.md`
