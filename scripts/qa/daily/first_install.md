# REQ-0327 首次接入的只读检查

适用于 SC-01、03、04、05。使用受审操作者机器上的固定版本 `first_install.py`，通过已核验的 SSH 通道单次观察 Linux 宿主。未依赖待部署镜像、在服应用的脚本或客户身份。脚本本身不连接 SSH。首次接入与升级控制器分离，检查不会签发许可。

## 受审范围

- 包只含已固定内容的 `site_preflight.py`、`media_preflight.py`、`site_collector.py` 的只读部分、`first_admission.py`。操作者独立核验引导器来源。引导器在本机与远端分别核验包摘要、规范化 JSON、文件全集和四个预置源码摘要。即使传输方能更换整个包并重算其摘要，仍须符合受审引导器的逐项固定值。不能从未审的候选 checkout 运行引导器。
- 固定解释器 /usr/bin/python3，隔离模式、禁写字节码、无第三方依赖。每个子检查有 20 秒上界，单项异常按失败汇总，其他取证继续。输出只返回元数据、汇总和阻断分类。不要回传密钥、未处理的日志、客户文件或配置内容。
- 可选持久安装仅新建 /opt/lucy-daily-first 目录（root、0700）及 v1.json（root、0400、无执行位）。安装使用私有临时文件和不覆盖硬链接发布，核对文件身份后重读验真。拒绝可被非 root 写入的祖先、符号链接、多重链接、额外文件、未知内容和不完整安装。相同内容再次安装返回 UNCHANGED，不自动更新或清理未知版本。无守护进程、开机任务、写闸初始化、密钥生成、路由修改或服务重启。
- 受审主机系统与操作者可信，root 陷落、Docker 日志轮换缺失、外部网关及未知旁路须另证。正式受信证据提供者、签发密钥和安装位置见 [站点采集器](site_collector.md)。工具包不能替代这些角色。

## 操作

在本地受审分支根目录，设置操作者已有的 `QA_HOST`。先用零安装方式。下例中的标准输入只携带只读检查包。

```sh
umask 077
mkdir -p inbox
py=scripts/qa/daily/first_install.py
digest=b9d3c94ce08cc9f90dbe077357cc544e7da30ccecc471cd5ef16235fe152ffa1
python3 -I -B "$py" pack > inbox/first.json
printf '%s  %s\n' "$digest" inbox/first.json | shasum -a 256 -c -
commandLine=$(python3 -I -B "$py" command inspect-stdin "$digest")
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ForwardAgent=no -o ClearAllForwardings=yes "${QA_HOST:?}" "$commandLine" < inbox/first.json
```

仅在确认允许持久安装后执行下列两步。安装成功仅说明工具包已写入并核过摘要。后续每次使用相同受审引导器执行 inspect。不要用应用账号取代独立的宿主操作方。

```sh
commandLine=$(python3 -I -B "$py" command install "$digest")
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ForwardAgent=no -o ClearAllForwardings=yes "${QA_HOST:?}" "$commandLine" < inbox/first.json
commandLine=$(python3 -I -B "$py" command inspect "$digest")
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ForwardAgent=no -o ClearAllForwardings=yes "${QA_HOST:?}" "$commandLine" </dev/null
```

检查返回 2 即 BLOCKED。返回 0 也只表示此次被动观测完整，始终保留 `switchAuthorized=false`。检查包不要求安装控制器，可以在尚未建立任何授信关系时正确拒绝。

## 首次接入如何判定

1. 读取主机身份、心跳、Docker 错误窗口和恢复容量。原进程不健康、有未处置事故、归档或异机验证不成立时保留当前服务。
2. 独立查验四路站点提供方与写闸路由是否各有真实 Unix stream 监听，拒绝仅有 socket 文件和多名同路径监听者。既有 admission.sqlite 须处于预期 DELETE 日志模式，使用只读连接与 500 ms 指令预算核对历史票据、提交、中止和未决数量。缺账本、未结算或仅有探针时均不认可覆盖。这里不读业务数据库，也不会主动制造一次业务提交。
3. 即使历史四路均有票据，仍保留 `coverageVerified=false`。旧票据可能早于本次进程，监听也不能证明请求真实经过写闸。受审运营方须另核实当前写者清单与绕过路径，并按 [写闸协议](write_fence.md) 对真实网关、已有直连 HTTP、直连 MCP 和后台入口发送新挑战，持续核对真实写入终态与封闭后的零分派。
4. 对仅在 TERM 后开始不可逆排空的旧版，不能在线通过复制宿主脚本来补齐进程内事务。缺已接入的可验证写入边界时，本合同下首次切换不可执行。保留原服务，待有真实写入边界或另经独立审查的首次迁移合同后再验。不能将封端口、模拟回执、制造历史票据或预先停服当作接入证明。

本地隔离测试运行 `python3 -B -m unittest discover -s scripts/qa/daily -p test_first_install.py -v`。使用临时目录和真实 Unix 监听，Linux 监听表和时钟为测试夹具，无线上写入。
