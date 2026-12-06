# attachment-ref-demo — REQ-0201 参考模拟提供方夹具包

> 单据附件引用数据合同（[Spec](../../docs/specs/lucy-20261206-attachment-reference-contract-spec.md) v0.3 /
> [Suite](../../docs/qa/uat/suites/attachment-reference-contract/suite.md)）的**模拟提供方夹具**：
> 模拟文件 + 冻结 sqlite 样本库（物理引用视图 16 列 + 隐藏 RLS 列）+ 冻结真值清单 + Lucy 配置模板。
> 本包是「数据提供方」的测试替身，不是 Lucy 的一部分；不含任何 Lucy 运行时代码。

## 目录

| 路径 | 职责 |
|---|---|
| `fixture/files/**` | 模拟原件（PDF/DOCX/XLSX/OFD，真实可解析；构建期生成并冻结） |
| `fixture/approval-fixture.sqlite` | 审批域基表 + `approval_attachment_ref`（16+1 列）+ `approval_docs` + 4 张负控视图 |
| `fixture/treasury-fixture.sqlite` | 资金域基表 + `treasury_attachment_ref` + `treasury_statements` |
| `fixture/truth-manifest.json` | **冻结真值清单**（各文件 size/MIME/小写 hex sha256+md5、行数、授权矩阵、网关上限）；运行期只读比对，禁止自插自查 |
| `project-template/ktx.yaml` / `webui/config/access.yaml` | Lucy 实例模板（3+1 角色：授权/受限/越权/资金域） |
| `project-template/semantic-layer/<conn>/_schema/main.yaml` | Manifest 占位（跑次时由真实扫描写入，同 sqlite-demo） |
| `project-template/semantic-overlays/` | 4 个语义层 source overlay（16 列登记；无 principal_id、无禁列） |
| `project-template/field-exposure/` | **strict-a 轨**字段暴露台账（隐藏 principal_id；现平台 GAP，默认不发布，见下） |
| `scripts/gen-fixtures.mjs` | 夹具构建器（`node scripts/gen-fixtures.mjs`；幂等重建+自检） |

## 关键事实（冻结）

- `maycur:WF-C-001`：3 个附件（`合同正文.pdf` 含冻结文本 `合同金额：人民币 128.50 万元，付款节点：验收后 15 个工作日`；
  两张同名 `发票.pdf` 的 `attachment_id` 分别为 `ATT-WF-C-001-INV-01` / `ATT-WF-C-001-INV-02`，内容不同）。
- `maycur:WF-C-002`：`补充协议.docx` 真实体积 > 网关上限 3 MiB → `is_readable=false` / `TOO_LARGE`。
- `maycur:WF-P-001`：0 附件（基表 1 条已删行，验证删除传播）。
- `maycur:WF-X-OTHER` / `maycur:WF-HR-001`：他人单据 / 被排除类型（HR），两域 0 行。
- 授权主体可见 4 行、受限主体仅见 `WF-C-001` 的 3 行、视图总行 8（按主体展开）。
- 资金域 `nexbank:BS-001`：1 张电子回单 PDF（`digest_algo=md5`）；`nexbank:BS-002`：`UNSUPPORTED_TYPE`。

## 运行（由 UAT 编排器驱动；不要手工 up）

```bash
# ATT_PROVIDER_BEARER 不设时使用测试常量（唯一落点 scripts/uat/attachment-ref-testenv.mjs）；
# 有真实凭证时以环境变量注入，严禁粘贴进任何文档/视图/日志。
node scripts/uat/attachment-ref-uat.mjs                    # 全量（默认会 build 镜像）
LUCY_ATTACHMENT_REF_SKIP_BUILD=1 node scripts/uat/attachment-ref-uat.mjs   # 复用已构建镜像
node scripts/uat/attachment-ref-uat.mjs --track strict-a   # 附加字段暴露台账实验臂（平台 GAP 取证）
node scripts/uat/attachment-ref-uat.mjs --prepare-only     # 只起栈 + 灌夹具 + R0
node scripts/uat/attachment-ref-uat.mjs --no-up --keep-stack  # 对已运行的栈重跑用例
```

栈：`deploy/compose/docker-compose.attachment-ref.yml`（端口 webui 55191 / MCP 57891 / 网关 58791 / 探针 58792）。

## 凭证边界（务必遵守）

- Lucy 测试 token 仅为测试常量，见 `scripts/uat/attachment-ref-testenv.mjs`（`access.yaml` 只存 sha256）。
- `provider_bearer` 经环境变量注入网关与取件脚本；**严禁**写入引用视图、Wiki、Skill 正文、语义层描述、stdout/日志。
- 取件脚本（`skills/attachment-fetch/`）只接受相对路径 `fetch_url`，关闭自动重定向，摘要 fail-closed。

## 平台 GAP（置顶，务必知悉）

「物理视图含隐藏 RLS 列 `principal_id`，语义层用于过滤但不对外暴露」在**交付分支 lucy-v0.40 + KTX 0.16.0**
上依赖字段暴露台账（`semantic-layer/<conn>/_exposure/*.yaml`）落地，而该落点会让 KTX 把台账当 overlay 装载并
使整连接查数失败（实测证据见 `docs/qa/uat/suites/semantic-source-field-exposure/runs/2026-11-14-claude-macmini-p0-wave-b.md`；
修复合同 `docs/specs/lucy-20261114-field-exposure-ledger-landing-fix-spec.md` 仍 v0.1-draft，未确权、未授权实现）。因此：

- **compat 轨（默认）**：不发布台账；行级过滤（`row_policy` 绑定 `principal_id`）完整生效并可验（ATT-03/04），
  但 `principal_id` 在 `lucy_catalog`/`lucy_read_source` 结果中**可见**——ATT-02 的隐藏列子断言按 **FAIL(KNOWN_GAP)**
  如实登记，不计静默 PASS。
- **strict-a 轨**：自动发布台账并观察 `reindex_failed`/`composeOverlay` 证据，随后自动 restore 恢复；
  产出的 run 证据即修复 Spec 的复测输入。
- 修复落地并复测通过后：compat 轨自动升级为可用（ATT-02 隐藏列断言转真 PASS），无需改夹具。
