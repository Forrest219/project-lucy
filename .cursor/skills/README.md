# `.cursor/skills` 索引

## 开发辅助

| Skill | 用途 |
|---|---|
| `explain-diff` | 轻量讲解刚完成的改动（背景 → 直觉 → 走读 → 五题自测）；跨设备靠 git 范围重跑，默认只写对话 |
| `lucy-stage-gap-radar` | 只读盘点停在 S3/S4 的 Spec、各自现状与推进到 S5 的缺口；含确定性扫描脚本与 `pm:gaps` 交叉验证 |

## 配置作者（分析师）

分析师可从已授权的数据库结构或业务材料起草 YAML 和 Markdown，也可离线审查已有定义。

| Skill | 用途 |
|---|---|
| `lucy-config-package` | 按需起草语义、Wiki、业务 Skill 和 Eval 并复核 |
| `lucy-semantic-author` | 生成 Schema Manifest + overlays |
| `lucy-wiki-author` | 生成 `/wiki` 业务口径 Markdown |
| `lucy-eval-author` | 生成 eval cases（测逻辑，不绑死样本日） |
| [lucy-business-skill-author](lucy-business-skill-author/SKILL.md) | 编写选源、核对与异常分支，输出未授权业务规程草稿 |
| [lucy-semantic-reviewer](lucy-semantic-reviewer/SKILL.md) | 只读定位占位描述、独立规则冲突及草稿引用问题 |
| `moji-intl-weekly-brief` | 墨迹国际化近 7 日经营周报（本地 Markdown） |
| `moji-intl-ops-dashboard` | 墨迹国际化近 7 日经营看板（JSON → 静态 HTML） |

### 离线试用（20261229.8）

宿主验收先做[连接隔离与轨迹核对](lucy-semantic-reviewer/references/host-isolation.md)。有效连接或身份范围无法确认时停止发题。仅核对离线草稿无需连接。

存量改动前先按[备份、恢复和分权验收](lucy-semantic-reviewer/references/recovery.md)另存原件。需要回退、检查说明能否被不同身份读取或验证实际问答时，按该文核对全过程。仅问数时无需运行作者工具。

已有定义优先按[存量维护流程](lucy-semantic-reviewer/references/maintenance.md)生成单表预览并复读。保留六个作者目录的同级关系，先读 [配置包编排](lucy-config-package/SKILL.md)。使用 Python 3.9+、PyYAML（本次 6.0.3），不用接库即可运行[合成折扣样例](lucy-semantic-reviewer/assets/demo/guide.md)。在仓库根执行：

```bash
R=".cursor/skills/lucy-semantic-reviewer"
D="$R/assets/demo"
python3 "$R/scripts/review.py" "$D/semantic" --mode upload --rules "$D/rules.yml" \
  --skill "$D/discount.skill.md" --wiki "$D/guide.md" --eval "$D/cases.yaml"
```

样例包含 16 道单轮题、2 道多轮题。多轮题按 turns 顺序逐轮投递。自然提问、指定规程与提供来源后的恢复分别记录，预算按整题累计。

已有语义可用 `python3 "$R/scripts/review.py" "<语义目录>"` 单独检查。未提供独立依据时退出 1（待核），规则冲突或输入错误退出 2，退出 0 仅为静态通过。不要把本地作者目录放进运行时业务 Skill 目录。此版仅供离线使用，客户版本兼容、发布与实际问答另验。

## 中文要求

各 Skill 均强制遵守 `references/chinese-copy-rules.md`（权威副本也在 `lucy-config-package/references/`）：

- 用户可见描述、Wiki 正文、Eval 题干/解析 **必须中文**
- 仅保留必要英文关键词（字段名、DAU/AF/USD、公式等）

## 语义契约门禁

`lucy-semantic-author` / `lucy-config-package` 交付前必须跑：

```bash
python3 .cursor/skills/lucy-semantic-author/scripts/lint-semantic-yaml.py <output_dir>
```

拦截非法 `joins[].relationship`（如 `many_to_many`）等 KTX 契约错误。规则见 `lucy-semantic-author/references/schema-lint-rules.md`。

## 用法示例

在 Cursor 对话中：

```text
用 lucy-config-package：
connection = mysql-aliyun
schema = chatbi
tables = 四张 ai_intl_* 
domain = chatbi_intl
输出到桌面 lucy_upload_chatbi_intl
```

或单独调用 `lucy-semantic-author` / `lucy-wiki-author` / `lucy-eval-author`。

## 与 `skills/` 目录的区别

| 路径 | 角色 |
|---|---|
| `.cursor/skills/explain-diff` | **开发理解**（讲 diff + 自测；随仓） |
| `.cursor/skills/lucy-*-author` | **配置生成**（作者工具） |
| 仓库根 `skills/` | **问答运行时** Skill（Agent 查数时用） |

## explain-diff 用法

```text
explain 这次改动
按 main...HEAD 再 explain / 再考我
```
