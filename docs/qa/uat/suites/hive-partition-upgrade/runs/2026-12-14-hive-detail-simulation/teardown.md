# 会话清理

在各自 env.sh 中使用 grainapp -f inbox/mj270/socket.yml --profile '*' down 和对照环境 grainapp -f inbox/mj270/clean/clean.yml --profile '*' down。数据载具走 02-site.sh down，复核内核值后再次按显式项目和 site-stack.yml down。无 down -v。逐项目容器、卷和内核值见 [回执](evidence/cleanup.txt)。
