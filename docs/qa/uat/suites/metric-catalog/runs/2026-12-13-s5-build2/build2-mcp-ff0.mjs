import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const PROJECT = "lucy-s5-build2-20261213";
const CONTAINER = `${PROJECT}-lucy-1`;
const BASE = "http://127.0.0.1:55251";
const OUT = path.resolve("inbox/metric-s5-build2/evidence");
const COMPOSE = [
  "compose", "--env-file", "/dev/null", "-p", PROJECT,
  "-f", "deploy/compose/docker-compose.demo.yml",
  "-f", "inbox/metric-s5-build2/docker-compose.override.yml"
];
await mkdir(OUT, { recursive: true });

function compose(args, env = {}) {
  return execFileSync("docker", [...COMPOSE, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env }
  });
}
async function waitHealthy() {
  for (let index = 0; index < 90; index += 1) {
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.status === 200) return;
    } catch {
      // not ready yet
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("health timeout");
}
async function mcp(name, args) {
  const encoded = Buffer.from(
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })
  ).toString("base64");
  const output = execFileSync(
    "docker",
    [
      "exec",
      CONTAINER,
      "node",
      "-e",
      `
      const body=Buffer.from(${JSON.stringify(encoded)},'base64').toString('utf8');
      fetch('http://127.0.0.1:7879/mcp',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer lucy-demo-agent-token'},body})
        .then(async r=>console.log(JSON.stringify({httpStatus:r.status,body:await r.text()})))
        .catch(e=>{console.error(e.message);process.exit(1)});
      `
    ],
    { encoding: "utf8" }
  );
  return JSON.parse(output.trim());
}

const calls = [];
try {
  compose(["up", "-d", "--force-recreate", "--no-deps", "lucy"], {
    LUCY_METRICS_MCP_ENABLED: "0"
  });
  await waitHealthy();

  const health = await fetch(`${BASE}/api/health`).then((response) => response.json());
  if (health?.data?.gitSha !== "b62fc0650fcd10ec37a8541d9244ce7665151922") {
    throw new Error(`unexpected gitSha ${health?.data?.gitSha}`);
  }

  for (const [name, args] of [
    ["metric_search", { query: "任意" }],
    ["metric_get", { id: "mcatmcp.any" }],
    ["lucy_metric_search", { query: "任意" }],
    ["lucy_metric_read", { id: "mcatmcp.any" }]
  ]) {
    calls.push({ name, ...(await mcp(name, args)) });
  }
} finally {
  compose(["up", "-d", "--force-recreate", "--no-deps", "lucy"], {
    LUCY_METRICS_MCP_ENABLED: "1"
  });
  await waitHealthy();
}

const forbidden = calls.every(({ body }) => /tool_forbidden/.test(body) && /isError"\s*:\s*true/.test(body));
const result = {
  at: new Date().toISOString(),
  candidate: "project-lucy:metric-s5-build2-b62fc065",
  ff: 0,
  assertions: [
    { id: "FF=0 all four metric tools forbidden", pass: forbidden, detail: calls.map(({ name, body }) => ({ name, body: body.slice(0, 200) })) }
  ],
  summary: { passed: forbidden ? 1 : 0, failed: forbidden ? 0 : 1 },
  calls
};
await writeFile(path.join(OUT, "build2-mcp-ff0.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ summary: result.summary, calls: calls.map(({ name, body }) => ({ name, text: body.slice(0, 120) })) }, null, 2));
