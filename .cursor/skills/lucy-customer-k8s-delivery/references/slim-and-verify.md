# 客户镜像瘦身与严格验收

## 为何虚胖（20261202-r1）

历史 Dockerfile 对仓库根 `COPY . .`。未收紧时 `docs/qa` UAT 证据单独约 **680 MB** 进 `/app/docs`，外层离线包可涨到 **~2.05 GiB**，触发 GitHub Release 单文件 **&lt; 2 GiB**（2147483648）上限。

现行交付依照统一 SOP 的多阶段构建、runtime-files.txt 逐文件清单和 G5 硬门禁。构建及归档都要查所有层与最终视图。`.dockerignore` 只负责缩小构建上下文。

## `.dockerignore` 合同（客户运行时）

**必须保留（帮助中心 SSOT）**

- `docs/SYSTEM_HANDBOOK.md`
- `docs/user-guide/`（与 `webui/server/help.ts` 白名单一致）

**必须排除（过程／证据，不进客户镜像）**

- `docs/qa`（最大头）
- `docs/plans` `docs/specs` `docs/reviews` `docs/runbooks` `docs/governance`
- `docs/backlog` `docs/lessons` `docs/releases` `docs/design` `docs/access-control`
- `docs/prompts` `docs/webui` `docs/licensing` `docs/uat` 及同类非运行时 docs
- 另见仓库现行 `.dockerignore`：agent-chat、security-e2e、playwright 报告、`**/*.tsbuildinfo` 等

改 dockerignore 后按授权提交并重新锁定源码，推送与重建分别核实授权；镜像 tag 的 shortSha 必须对上该提交。

## 帮助白名单（抽检时逐项）

来自 `webui/server/help.ts`：

- 页面：`HELP_GUIDE_PAGES`（20 个 html）
- 参数：`integration-mcp-cases.json`、`integration-mcp-shards.json`
- 样式：`assets/user-guide.css`
- 图：`lucy-architecture-diagram.html`、`lucy-docs-flows.html`
- 客户端代码块：`integration-mcp-python-java.html` 内 `pre#python-client` / `pre#java-client`

## 严格 check（全部 OK 才宣称瘦身正确）

在 slim 镜像 tag 与 `inbox/customer-delivery-<suffix>/` 上执行：

### 1. 裁剪意图

```bash
IMG=project-lucy:customer-amd64-<VERSION>-<date>-<sha>
docker run --rm --platform linux/amd64 --entrypoint sh "$IMG" -c '
  du -sh /app/docs
  test ! -e /app/docs/qa
  test -r /app/docs/SYSTEM_HANDBOOK.md
  test -d /app/docs/user-guide
'
```

对照虚胖镜像（若仍在本地）：`/app/docs` 应从数百 MB 落到 **&lt; ~2 MB**；差集应主要是 `docs/qa` 等被 ignore 的树，而不是少了 `webui`／依赖。

### 2. 帮助合同

- 仓库 `find docs/user-guide -type f` 与镜像 `/app/docs/user-guide` **文件集一致**
- 白名单文件均可读；handbook 非空且含标题
- （可选更严）起栈后打开 WebUI `/help` 能渲染 handbook

### 3. 制品身份

- 包内 `image/image-identity.json` 的 `configId`／`platformManifestDigest`／`indexDigest` 按各自类型对照归档和 BUILD-INFO，核实本地 Docker ID 对应其中的实际身份，不混用不同摘要
- `platform` = `linux/amd64`
- 流式校验：`tar -xOf <pkg> …/image/*.tar | shasum -a 256` == `image/image-tar.sha256`
- 外层包与 Helm：本地 SHA256 与旁路及下载后重算值一致，另核对本地与 GitHub 资产字节数

### 4. 发布门禁

- 外层 `< 2147483648`
- G0–G8／K6 在本轮构建日志中通过（不复用未重跑门禁的旧 tar）
- 双 Release 资产齐全；短链／归档均指向同一大包 SHA

## 判定口诀

**变小 ≠ 正确。**  
正确 = 禁止树缺席 + 帮助白名单齐全 + digest／SHA 闭环 + 包可上传 + 不覆盖历史 Release。
