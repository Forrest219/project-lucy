---
name: lucy-customer-k8s-delivery
description: >-
  Use when the user asks to 出客户包、打客户 amd64 镜像、K8s integration 交付包、
  Forrest219/lucy-customer-delivery Release、公共发布 --public-release、
  镜像瘦身／虚胖／GitHub 2GiB、或复盘／重跑 2026xxxx-rN 客户交付；also when
  packaging customer K8s offline tarball + Helm dual-release after a product
  line bump (0.30／0.35…).
---

# Lucy 客户 K8s 交付包（Agent 编排）

把「干净源码 → amd64 镜像 → 离线包 → 双 Release」做成可复用流程。门禁正文仍以
[`docs/runbooks/customer-amd64-image-build-checklist.md`](../../../docs/runbooks/customer-amd64-image-build-checklist.md)
为 SOT；本 Skill 只管 **Agent 决策顺序、红线与 2026-12-02 虚胖复盘后的瘦身／验收**。

## 何时用／不用

| 用 | 不用 |
|---|---|
| 客户／公共 GitHub 出包、平滑升级候选包 | 本机 `demo:upgrade`（走 compose 规则） |
| 修 `.dockerignore` 后重打客户镜像 | 改产品功能却顺手「也出一包」 |
| 包超过 ~2 GiB 或 GitHub 拒收 | 待测包 `*-test`（见 k8s-test-package 原则） |

## 硬前置（任一失败 → 停，不凑包）

1. **分支与产品线对齐**：确认 `VERSION`、`deploy/k8s/helm/lucy/Chart.yaml` 的 `version`／`appVersion`。
2. **与 origin 同步**：本地落后远程 → 先 pull／rebase；**禁止**用过期 HEAD 出声称「最新」的包。
3. **clean porcelain**：`git status` 无未提交改动。封包脚本会拒脏树；镜像 tag 含 `git rev-parse --short HEAD`。
4. **不覆盖历史 Release**：新后缀（如 `20261202-r2`）；虚胖未上架候选作废写进 notes，勿改写已发 tag。
5. **不宣称可上线**：默认 `productionReady=false`；notes 写清 D 项延期／排除范围。正式产品 tag（如 `v0.35.0`）≠ 客户包 tag。

## 执行清单

复制并勾选：

```text
- [ ] 读本 Skill + customer-amd64-image-build-checklist（G0–G8／K6）
- [ ] 确认 VERSION／Chart.appVersion／目标后缀 YYYYMMDD-rN
- [ ] git fetch；不落后 origin；working tree clean（需改 dockerignore 则先 commit+push）
- [ ] 构建前预估体积：docs/qa 等是否会进 COPY（见 references/slim-and-verify.md）
- [ ] bash scripts/release/build-customer-amd64-image.sh
      （Apple Silicon：勿 docker buildx create --use；builder 用 --builder）
- [ ] 记录 tag：project-lucy:customer-amd64-<VERSION>-<date>-<shortSha>
- [ ] bash scripts/gates/build-k8s-delivery-package.sh \
        --image-tag <tag> \
        --output inbox/customer-delivery-<suffix>/lucy-k8s-integration-delivery-<suffix>.tar.gz \
        --version-suffix <suffix> \
        --public-release
- [ ] 外层包 < 2147483648 字节；否则按 slim 参考修 dockerignore 后升 rN 重打，禁止硬传超限包
- [ ] 写／核对 RELEASE_NOTES、VERSION-COMPARE、CUSTOMER-VALUES-MUST、GH body（D7 等阻断项）
- [ ] 严格验收（见 references/slim-and-verify.md）全部 PASS
- [ ] 双 Release 到 Forrest219/lucy-customer-delivery：
        归档 lucy-k8s-integration-<suffix> + 短链 <suffix>（--latest）
- [ ] 回复用户：短链／归档 URL、包 SHA、Helm SHA、镜像 tag、digest、相对上版／虚胖差
```

## 发布形态（公共仓）

- **仓库**：`Forrest219/lucy-customer-delivery`
- **双 tag**：归档 `lucy-k8s-integration-YYYYMMDD-rN` + 短链 `YYYYMMDD-rN`（短链可 `--latest`）
- **资产**：大包 `.tar.gz` + `.sha256`、Helm `.tgz` + `.sha256`、notes／compare／values-must
- **`--public-release`**：不签发客户引导密钥（C20 N/A）；密钥类私有附件不进公共包

## 红线（本会话事故提炼）

1. **禁止** `Architecture=amd64` 元数据代替 G2 ELF；**禁止**盲复用历史 `*.tar`。
2. **禁止** `FROM --platform=$BUILDPLATFORM`；**禁止** `docker buildx create --use` 污染 demo builder。
3. **禁止**把 `docs/qa` UAT 证据、specs／plans／reviews 等过程树打进客户镜像（帮助中心只需 handbook + user-guide）。
4. **禁止**超 GitHub 2 GiB 仍上传；虚胖候选留本地即可，用瘦身 rN 取代。
5. **禁止**覆盖已发客户 Release；**禁止**把客户包当成「产品线正式切版／可上线」。
6. Mac 上 QEMU `ktx` `signal 11` **不能**单独作废已过 G1/G2 的镜像；G4/G4b 以 amd64 原生为准（待测包原则）。

## 完成时回复用户（中文）

1. 短链 + 归档 Release URL  
2. 外层包／Helm SHA256；是否 < 2 GiB  
3. 镜像 tag + config／platform／index digest  
4. 源码 SHA（clean）与相对上版／虚胖说明  
5. 已知排除项（如 D7）与 `productionReady=false`

## 参考

- [瘦身与严格验收](references/slim-and-verify.md)
- 错题：[docs/lessons/2026-12-02-customer-image-docs-qa-bloat.md](../../../docs/lessons/2026-12-02-customer-image-docs-qa-bloat.md)
- 待测包（非客户）：[`.cursor/rules/lucy-k8s-test-package.mdc`](../../rules/lucy-k8s-test-package.mdc)
