# 分发包实际 CLI 的 L 局部证据

| 元数据 | 记录 |
|---|---|
| 对应 | REQ-0254；[执行矩阵](case-matrix.md)的 L 局部证据层 |
| 局部结论 | **PASS_LOCAL_CLI_ONLY：17／17局部场景通过，40次顶层实际子进程调用，0超时** |
| 执行时间 | 2026-12-12 03:38:40.509～03:38:47.690 UTC（北京时间11:38:40.509～11:38:47.690） |
| 候选快照 | **原分发包0.1.0**，来源`inbox/req0254-lucy-connect-0.1.0`；执行前复制到canonical临时私有目录并冻结清单 |
| 原包manifest SHA-256 | `4de0bff187ab839b5afcddd29b20c285333402807ea5c5704f8c02967feef3d7` |
| 环境 | macOS／arm64；Node`v24.18.1`；Claude Code`2.1.317`，仅使用其原生MCP配置命令 |
| 隔离范围 | 独立`CLAUDE_CONFIG_DIR`、私有state及Skill目录；随机合成凭据；已有用户配置未触碰 |
| 证据来源 | [脱敏JSON](../../../../../../../inbox/req0254-uat/driver/local-cli-summary.json) · [执行脚本](../../../../../../../inbox/req0254-uat/driver/local-cli-evidence.mjs) |

本结果**不是整套UAT PASS，也不是0.1.1重跑结果**。本过程没有启动Docker、Lucy MCP服务或模型，没有使用实际宿主认证、真实Token或业务数据，没有调用现有单测。它通过独立目录包的实际Node CLI及隔离的真实`claude mcp add/remove`配置命令，证明下列文件、配置与恢复行为。40次调用包含版本检查、夹具建立及一次短命锁拥有进程；嵌套原生命令不另计成40个模型回合。

## 逐项局部结果

下列时长是对应局部场景的实际墙钟，含夹具操作；不是首问时延、API预算或MIP样本。每项的原始调用可按`local-NNN`在脱敏JSON中对账。

| ID | 观察结果 | 调用关联 | 墙钟ms | L结果 |
|---|---|---|---:|---|
| LCLI-01 | 未提供外部摘要时校验返回`trusted:false`；本地冻结摘要匹配时`trusted:true` | 004～005 | 84 | PASS |
| LCLI-02 | 自洽但被改写的manifest仅能获得“不可信”校验；原冻结摘要明确拒绝 | 006～007 | 87 | PASS |
| LCLI-03 | manifest越界路径在读取不存在的凭据文件前被`PACKAGE_PATH_INVALID`拒绝；未创建state／Skill／原生Lucy项 | 008 | 49 | PASS |
| LCLI-04 | 实际安装只报`reload_pending`；state／profiles／runtime为0700，profile／runtime入口／输入文件为0600；Skill0755仅含公开载荷；原生配置不含凭据 | 009 | 367 | PASS |
| LCLI-05 | 不重新提供凭据的重复安装复用保存值，只保留一个原生服务项，runtime不变 | 010 | 127 | PASS |
| LCLI-06 | 错误Skill目录名及symlink祖先均拒绝；他方目录、原profile及原生配置保持 | 011～012 | 159 | PASS |
| LCLI-07 | 保存的profile改成0644后，实际`status`以`UNSAFE_PERMISSIONS`拒绝；恢复0600后重新可读脱敏状态 | 013～014 | 87 | PASS |
| LCLI-08 | 仅卸载Skill后原生项、profile及独立runtime保持；删除本次使用的输入文件和安装源快照后，新Node进程仍能从保留runtime执行`status` | 015～016 | 91 | PASS |
| LCLI-09 | 换到另一原生配置namespace后，安装和显式移除均以`CLIENT_NAMESPACE_CHANGED`停止；原配置／凭据保持，新namespace未写入 | 017～018 | 87 | PASS |
| LCLI-10 | 原生连接被追加用户自有参数后，重复安装及显式移除均以`CONNECTION_CONFLICT`拒绝，外部编辑及profile保持 | 019～020 | 121 | PASS |
| LCLI-11 | 活PID、损坏记录及其他工具归属的锁均拒绝修复，锁和已有配置保持 | 021～023 | 163 | PASS |
| LCLI-12 | 已退出子进程留下的锁阻止安装写入；显式`repair-lock`修复后可重试，空锁再次修复为无操作 | 024～028 | 2861 | PASS |
| LCLI-13 | 受控后版包用错误外部摘要校验时拒绝，旧连接不变；用其正确本地冻结摘要才通过 | 029～031 | 132 | PASS |
| LCLI-14 | 用自洽后版替换已安装Skill后，从该Skill自身发起卸载，仍按原记录digest拒绝，不删除被修改目录或连接 | 032 | 58 | PASS |
| LCLI-15 | 新版登记时注入一次原生`mcp add`退出73；CLI恢复旧连接／runtime；正常重试可升级，再降回原版，两个无关服务保持 | 033～035 | 2099 | PASS |
| LCLI-16 | 未知自动客户端及未知manual目标明确拒绝；`generic`／`cursor`手工指导仍可取得且要求重载后验证首问 | 036～039 | 171 | PASS |
| LCLI-17 | 显式移除只删选中profile及原生项；两个无关MCP服务、未知字段和共享runtime保持，不吊销服务端Token | 040 | 186 | PASS |

LCLI-13～15的`0.1.1-local-uat`是从0.1.0载荷构造的**受控测试夹具**，不是后续正式开发包0.1.1，也不是历史客户发布。LCLI-15使用显式一次性原生命令故障包装器；真正的移除、回滚和重试仍调用真实Claude Code配置命令，不把该包装器称为宿主／模型故障实测。

## 安全与清理

40次顶层调用的argv、普通stdout、普通stderr均以进程内合成凭据全值及16／8字符前缀扫描，**合计0命中**；原生配置另在私有进程内核对不含合成凭据。公开JSON只保留错误码、状态、命中数、字节数和墙钟，不含凭据、私有配置原文或私有临时路径。扫描不包括未启动的模型对话／Docker服务，不能据此推断那些面已无泄漏。

私有输入及profile均在0700父目录中；测试过程中只在自有隔离样本上修改权限／manifest／锁／原生项。结束时自有临时根已整体移除，检查结果为`ownedTemporaryRootRemoved:true`；`otherUserConfigTouched:false`。本过程未创建容器，无Compose退出操作。

脱敏JSON文件SHA-256：`7f89c597213dd82eedf1a32521ad2b918559a31b7d446873ba9c2fbd4b5b0777`。执行脚本SHA-256：`140187ebee1949a22f8452c28fd2dc6f09a9bdbcd95f4659175559360dd250b0`。这些是证据文件摘要，不是凭据摘要。包摘要仅证明本地冻结与一致性，不证明发布者身份或公开下载渠道已发布。

## 0.1.1文档差集静态CR

后续只读审查了0.1.1的`SKILL.md`、`references/recovery.md`、README及release清单，没有重跑上述17项或改产品。0.1.1清单SHA-256与委托执行者提供的外部值一致：`8b13846dcc92c0e1d7de675c167ef7fca634b3aac0bceb2d6bca9910508d1eaa`；逐文件字节数／hash与清单一致，分发载荷与源码一致。与原0.1.0比较，只有README、SKILL、recovery三份正文及release清单变化，执行脚本未变。

静态CR未发现此次差集引入的阻断项：指导明确允许包脚本／宿主认证模块接收并读取凭据，只禁止Agent读取秘密文件进入模型，因此不妨碍`install --token-file`、保存凭据复用／轮换、`status/list`、`doctor`或`repair-lock`。宿主权限拒绝时停止的是被拒绝阶段，并保留未核实状态；手工MCP与既有合法问数路径仍保留。README只称UAT进行中，没有提前声明支持认证通过。

这一静态结论不能证明真实Agent一定遵守“权限拒绝后停止”和“不读取秘密文件”，该负臂仍须由真实宿主取证；不能把文字修订直接标成安全行为PASS。

## 仍需H＋D证据

本文件不能替代真实Skill发现／宿主重载、Docker Lucy初始化及动态指导、源数据金样本首问、行／对象／通道权限、撤权、服务端规则更新、TLS及重定向、四态新宿主会话真查、真实升级卸载后真查、用户操作减少和MIP。尤其LCLI-08只证明**新Node进程能执行保留runtime的status**，不是冷启动真实Claude模型已问数成功。

完整套件状态与必做分母仍以执行矩阵、suite及测试台为准；此处17个L结果不得替换R0＋01～20或补齐缺席宿主／MIP的PASS。
