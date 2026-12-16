import { buildAdminPassword } from "./run-credentials.mjs";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const BASE = "http://127.0.0.1:55251";
const PROJECT = "lucy-s5-build2-20261213";
const CONTAINER = `${PROJECT}-lucy-1`;
const COMPOSE = [
  "compose", "--env-file", "/dev/null", "-p", PROJECT,
  "-f", "deploy/compose/docker-compose.demo.yml",
  "-f", "inbox/metric-s5-build2/docker-compose.override.yml"
];
const OUT = path.resolve("inbox/metric-s5-build2/evidence");
await mkdir(OUT, { recursive: true });

function execInContainer(code) {
  return execFileSync("docker", ["exec", CONTAINER, "node", "-e", code], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024
  });
}

execInContainer(String.raw`
const fs=require('fs'),path=require('path');
const {createRequire}=require('module');
const yaml=createRequire('/app/webui/package.json')('yaml');
const metricsDir='/data/lucy/config/metrics';
const sem='/data/lucy/config/semantic-layer/demo-mysql';
fs.mkdirSync(metricsDir,{recursive:true});
fs.mkdirSync(path.join(sem,'_schema'),{recursive:true});
const now=new Date().toISOString();
const metrics=[];
for(let i=1;i<=500;i++){
  const suffix=String(i).padStart(4,'0');
  metrics.push({
    id:'mcatperf.metric_'+suffix,
    name:'metric_'+suffix,
    display_name:'性能指标 '+suffix,
    description:'500 指标/2000 语义源表健康巡检预算夹具。',
    synonyms:[],
    governance:{status:'certified',owner:'性能UAT',updated_at:now},
    binding:{status:'bound',connection:'demo-mysql',source:'dataforai.superstore_orders',measure_ref:'total_sales'}
  });
}
fs.writeFileSync(path.join(metricsDir,'mcatperf.yaml'),yaml.stringify({
  schema_version:'1.0',domain:'mcatperf',display_name:'性能夹具',metrics
}));
const tables={};
for(let i=1;i<=2000;i++){
  const suffix=String(i).padStart(4,'0');
  const table='mcat_perf_'+suffix;
  tables[table]={
    table:'mcat_perf.'+table,
    columns:[{name:'id',type:'number'},{name:'occurred_at',type:'time'},{name:'amount',type:'number'},{name:'region',type:'string'}],
    measures:[{name:'total_amount',expr:'sum(amount)',description:'Synthetic performance metadata'}],
    segments:[{name:'active_records',expr:'id > 0'}]
  };
  fs.writeFileSync(path.join(sem,table+'.yaml'),yaml.stringify({
    name:table,grain:['id'],
    measures:[{name:'total_amount',expr:'sum(amount)',description:'Synthetic performance metadata'}],
    segments:[{name:'active_records',expr:'id > 0'}]
  }));
}
fs.writeFileSync(path.join(sem,'_schema','mcatperf_perf.yaml'),yaml.stringify({tables}));
console.log(JSON.stringify({metrics:500,sources:2000}));
`);

async function login() {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({ adminId: "s5b2_admin", password: buildAdminPassword })
  });
  if (response.status !== 200) throw new Error(`login ${response.status}`);
  return response.headers.get("set-cookie")?.split(";")[0] ?? "";
}

async function health(cookie) {
  const started = performance.now();
  const response = await fetch(`${BASE}/api/metrics/health`, {
    headers: { cookie, origin: BASE }
  });
  const text = await response.text();
  const timing = response.headers.get("server-timing");
  const match = timing?.match(/(?:^|,)\s*total;dur=([\d.]+)/);
  return {
    status: response.status,
    rttMs: +(performance.now() - started).toFixed(2),
    serverTotalMs: match ? Number(match[1]) : null,
    summary: (() => { try { return JSON.parse(text).data?.summary; } catch { return null; } })()
  };
}

function p95(samples) {
  const values = samples.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  return values.length ? values[Math.ceil(0.95 * values.length) - 1] : null;
}

async function sample(label, cookie, count = 5) {
  const rows = [];
  for (let i = 0; i < count; i += 1) rows.push(await health(cookie));
  return { label, samples: rows, p95RttMs: p95(rows.map((row) => row.rttMs)), p95ServerMs: p95(rows.map((row) => row.serverTotalMs)) };
}

let cookie = await login();
// Warm-up is an explicit cache-build step, not a measured sample: the first
// health request after fixture installation necessarily builds the index.
await health(cookie);
const warm = await sample("warm", cookie);

const list = await (await fetch(`${BASE}/api/metrics`, { headers: { cookie, origin: BASE } })).json();
if ((list.data?.items ?? []).length !== 500) throw new Error(`expected 500 metrics, got ${(list.data?.items ?? []).length}`);

const update = await fetch(`${BASE}/api/metrics/mcatperf.metric_0001`, {
  method: "PUT",
  headers: { "content-type": "application/json", cookie, origin: BASE },
  body: JSON.stringify({
    name: "metric_0001",
    domain: "mcatperf",
    display_name: "性能指标 0001",
    description: "指标写入后 health-only 失效重算。",
    synonyms: [],
    governance: { status: "certified", owner: "性能UAT" },
    binding: {
      status: "bound",
      connection: "demo-mysql",
      source: "dataforai.superstore_orders",
      measure_ref: "total_sales"
    }
  })
});
if (update.status !== 200) throw new Error(`update ${update.status}`);
const invalidate = await sample("invalidate", cookie);

execFileSync("docker", [...COMPOSE, "restart", "lucy"], { encoding: "utf8" });
for (let i = 0; i < 90; i += 1) {
  const ready = await fetch(`${BASE}/api/readyz`).catch(() => null);
  if (ready?.status === 200) break;
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
cookie = await login();
const cold = await sample("cold", cookie);

const result = {
  at: new Date().toISOString(),
  candidate: "project-lucy:metric-s5-build2-b62fc065",
  fixture: { metrics: 500, semanticSources: 2000 },
  warm,
  invalidate,
  cold,
  pass: [warm, invalidate, cold].every((arm) => arm.p95ServerMs !== null && arm.p95ServerMs <= 150)
};
await writeFile(path.join(OUT, "perf-500-2000.json"), JSON.stringify(result, null, 2) + "\n");

execInContainer(String.raw`
const fs=require('fs'),path=require('path');
const metricsDir='/data/lucy/config/metrics';
const sem='/data/lucy/config/semantic-layer/demo-mysql';
fs.rmSync(path.join(metricsDir,'mcatperf.yaml'),{force:true});
fs.rmSync(path.join(sem,'_schema','mcatperf_perf.yaml'),{force:true});
for(let i=1;i<=2000;i++) fs.rmSync(path.join(sem,'mcat_perf_'+String(i).padStart(4,'0')+'.yaml'),{force:true});
console.log('cleaned');
`);
console.log(JSON.stringify(result, null, 2));
