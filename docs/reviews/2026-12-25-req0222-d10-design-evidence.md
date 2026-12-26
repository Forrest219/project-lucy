# REQ-0222 · D10 设计验证（2026-12-25）

基线 `257144616080ea40b05dd203424837f73d76e4b4`，对应 [实施计划](../plans/lucy-20261209-doris-external-hive-partition-guard-plan.md)、[验收矩阵](../qa/uat/suites/doris-external-hive-partition-guard-fup/d10-acceptance.md) 和 [评审记录](2026-12-25-req0222-d10-kimi-review.md)。仅对设计前提做离线试验，不是修复候选，不计入 PGD-F06 或 MIP。

## 1. 同一来源的权限对照

在 webui 目录用 `node_modules/.bin/vitest run server/__tests__/acl-capability.test.ts server/__tests__/field-exposure.test.ts server/__tests__/field-exposure-sc12-sc13.test.ts`，Vitest 4.1.9，3 文件 65/65 通过。测试为本轮新跑，非沿用专项镜像的同数结果。见 `acl-capability.test.ts:232–273,377–396` 的多角色工具×来源和目录枚举，`field-exposure.test.ts:421–488` 的维度与过滤引用，`field-exposure-sc12-sc13.test.ts:149–155` 的同源共享排除集。

另在隔离测试根用上述已有 ACL 夹具调用现有 `lucyCatalog` 和 `authorizeAndRewrite`，取同一来源 pub_orders，维度 amount，分别不带过滤、带同列 eq。以下四项仅验证 ACL 入口，测试 Manifest 没有真实列定义，不能代验列存在、KTX 执行、分区输出或最终授权。tsx 首次在沙箱中创建 IPC 管道失败，允许后复跑成功。

```text
multi_role_agent listed 0 false capability_forbidden:lucy_query:warehouse|pub|pub_orders|pub.pub_orders
multi_role_agent listed 1 false capability_forbidden:lucy_query:warehouse|pub|pub_orders|pub.pub_orders
join_agent listed 0 true -
join_agent listed 1 true -
```

该模型在给定来源支持“可列目录、无查询能力”，并未给出同一身份同一物理列的独立 filter 位。字段层须在实际字段存在且同一授权与发布快照下同时检查维度与过滤引用。口径绑定的特定请求限制（`proxy/caliber-binding.ts:791–829`）不能升格为字段 ACL，绝不据目录放行实际查询。

## 2. 早期探索与编码量级

按 [DEVELOPMENT.md](../governance/DEVELOPMENT.md#部署拓扑与并发一致性边界) 单进程边界，以下双进程 SQLite 试验仅保留历史，已弃用该设计。它不是当前方案的证明、验收项或交付阻断。仅编码测量供预算参考。

独立 Compose 项目 `lucy-d10-design-25714461`，禁网、只读根、2 CPU／4 GiB、无额外 swap。使用[前次专项镜像](../qa/uat/suites/doris-external-hive-partition-guard-fup/runs/2026-12-25-codex-pgd-f06.md)（本地 ID `8370078ae211`），仅启动 Node 试验，未启动 Lucy。运行 `docker compose -f deploy/compose/model.yml -p lucy-d10-design-25714461 run --rm --no-deps -T model` 后同项目 down。返回 0。内存向量单位字节，依次为 cgroup current、累计 peak、进程 RSS。held 末列为自循环开始的累计毫秒。

```text
ordering=ok [Object: null prototype] { epoch: 5, dirty: 1, mode: 1 }
v22.23.5 arm64 200000 100000 4294967296 base [ 96645120, 97443840, 47734784 ]
bytes=ok [ 138473472, 247152640, 97386496 ]
held 1 [ 173764608, 247152640, 133050368 ] 150
held 20 [ 686678016, 691752960, 644530176 ] 3817
released [ 613605376, 691752960, 569872384 ] low 0
high 0
max 0
oom 0
oom_kill 0
oom_group_kill 0
sock_throttled 0
```

- 父进程在同一 SQLite 文件上持有 `BEGIN IMMEDIATE` 时，另一进程取写锁返回 BUSY。释放后写入成功，原票失效。再次写回初值仍失效。写入 dirty 后 SIGKILL 留下 epoch 5、dirty 1，新旧票均不可发。这里只验证互斥、代次和中断残留，使用容器临时文件系统和实验性 node:sqlite。未模拟实际发布、磁盘断电、跨容器共享卷、socket、审计或恢复。不用于推论现行产品顺序。
- 用引号、反斜杠、换行和中文填充嵌套 JSON，校准最终 UTF-8 为 8 MiB±1 和恰好 8 MiB。串行生成并同时保留 20 组、每组 3 份 8 MiB 缓冲。累计峰值约 660 MiB，20 组耗时 3817 ms。清引用并请求 GC 后 current 仍约 585 MiB。此为压力样本，不证明产品并发吞吐或堆上界。未测 Lucy 基线，严禁用此处 base 代填。
- 预算按最坏预留而非均值推导。试验同时保留 480 MiB 有效载荷，观测增量约 568 MiB。Plan 的 4 GiB 档对 20 槽单列 1280 MiB 额度，额外 128 MiB 共享，4 GiB 档另留 512 MiB 不可借。既有服务、水位、配额与未释放内存均须独立核验。

## 3. 复算材料

以下仅为离线试验原文。以仓库根的 `inbox/d10/final/control.mts` 运行 `webui/node_modules/.bin/tsx inbox/d10/final/control.mts`。在同一临时目录下分别放置 `deploy/compose/model.yml` 与 `model.cjs`。使用相同本地镜像，缺失时不要替换为 latest。每次必须新建一次性容器，内存和时间可浮动。

`control.mts` SHA-256 `9cdcc0c75cf5c940b83b1a564e73b1885d0d1c9218028bb8fc898e638cdef1de`

```ts
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
const f=await readFile('webui/server/__tests__/acl-capability.test.ts','utf8')
const root=await mkdtemp('inbox/d10/final/acl-')
for(const [file,name] of [['webui/config/access.yaml','ACCESS'],['semantic-layer/warehouse/_schema/fin.yaml','FIN_SCHEMA'],['semantic-layer/warehouse/_schema/pub.yaml','PUB_SCHEMA'],['semantic-layer/otherdb/_schema/ext.yaml','EXT_SCHEMA'],['ktx.yaml','']]){
 const key=name?'const '+name+'_YAML = `':'`connections:'
 const data=(name?'':'connections:')+f.split(key)[1].split('`')[0]
 await mkdir(root+'/'+file.split('/').slice(0,-1).join('/'),{recursive:true})
 await writeFile(root+'/'+file,data)
}
process.env.KTX_PROJECT_ROOT=process.cwd()+'/'+root;process.env.LUCY_CONTENT_ROOT='.'
const {authorizeAndRewrite,lucyCatalog}=await import('../../../webui/server/proxy/acl.ts')
for (const userId of ['multi_role_agent','join_agent']){
 const id={userId,tokenLabel:'unit-test',tokenHashPrefix:'unit-test'}
 const view=await lucyCatalog(id);assert(view.sources.some(s=>s.sourceName==='pub_orders'))
 for(const filters of [[],[{field:'pub_orders.amount',op:'eq',value:1}]]){
  const r=await authorizeAndRewrite(id,'lucy_query',{connectionId:'warehouse',dimensions:[{field:'pub_orders.amount'}],filters})
  console.log(userId,'listed',filters.length,r.allowed,r.reason||'-')
  assert.equal(r.allowed,userId==='join_agent')
 }
}
```

`deploy/compose/model.yml` SHA-256 `61e1f9f980c605eefc06eefed85f52ce3deb571e8a64fe41c35ce0821b212a41`

```yaml
services:
  model:
    image: project-lucy:pgd-f06-25714461-local
    pull_policy: never
    network_mode: none
    read_only: true
    tmpfs: ["/tmp:size=16m"]
    cpus: 2.0
    mem_limit: 4g
    memswap_limit: 4g
    cap_drop: [ALL]
    volumes: ["../../model.cjs:/model.cjs:ro"]
    entrypoint: ["node", "--expose-gc", "/model.cjs"]
```

`model.cjs` SHA-256 `318cbebe7618069f9cfeb3e1a39bed06303917928bea49f880209573ec188d82`

```js
const {DatabaseSync}=require('node:sqlite'),{spawnSync}=require('node:child_process'),fs=require('node:fs'),a=require('node:assert/strict');
const db=new DatabaseSync('/tmp/order.db');
db.exec('PRAGMA busy_timeout=0; PRAGMA synchronous=FULL');
const read=()=>db.prepare('SELECT epoch,dirty,mode FROM d').get();
const begin=()=>db.exec('BEGIN IMMEDIATE');
if (process.argv[2]) {
  try {begin()} catch(e){if(e.errcode===5)process.exit(5);throw e}
  db.exec('UPDATE d SET epoch=epoch+1,dirty=1; COMMIT');
  if(process.argv[2]==='kill')process.kill(process.pid,'SIGKILL');
  begin();db.exec('UPDATE d SET epoch=epoch+1,dirty=0,mode=1-mode; COMMIT');
  process.exit(0)
}
db.exec('CREATE TABLE d(epoch INTEGER,dirty INTEGER,mode INTEGER); INSERT INTO d VALUES (0,0,1)');
const write=(op='flip')=>spawnSync(process.execPath,[__filename,op],{stdio:'ignore'});
const accept=t=>{const s=read();return !s.dirty && s.epoch===t.epoch};
let t=read();begin();a(accept(t));a.equal(write().status,5);a(accept(t));db.exec('COMMIT');
a.equal(write().status,0);a(!accept(t));a.equal(write().status,0);a.equal(t.mode,read().mode);a(!accept(t));
t=read();a.equal(write('kill').signal,'SIGKILL');a(read().dirty);a(!accept(t));a(!accept(read()));
console.log('ordering=ok',read());db.close();
const cg=f=>fs.readFileSync('/sys/fs/cgroup/'+f,'utf8').trim();
const mem=()=>[Number(cg('memory.current')),Number(cg('memory.peak')),process.memoryUsage().rss];
console.log(process.version,process.arch,cg('cpu.max'),cg('memory.max'),'base',mem());
const B=8388608, hold=[],rep='汉"\\\n';
const encode=n=>JSON.stringify({jsonrpc:'2.0',id:1,result:{content:[{type:'text',text:JSON.stringify({sources:[{x:rep.repeat(400000)+'x'.repeat(n)}]},null,2)}]}});
const fill=B-Buffer.byteLength(encode(0));a(fill>0);
for(let i of [-1,0,1])a.equal(Buffer.byteLength(encode(fill+i)),B+i);
global.gc();console.log('bytes=ok',mem());
const start=performance.now();
for(let i=1;i<=20;i++){
 const body=Buffer.from(encode(fill));a.equal(body.length,B);
 hold.push(body,Buffer.concat([body]),Buffer.from(body));
 if(i===1||i===20)console.log('held',i,mem(),Math.round(performance.now()-start));
}
a.equal(hold.length,60);hold.length=0;global.gc();console.log('released',mem(),cg('memory.events'));
```
