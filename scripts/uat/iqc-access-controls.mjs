// IQC-10 opt-in live controls. Only the synthetic ID-G and an isolated
// Compose service are changed. Do not accept receipts from another run.
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { parse, stringify } from "yaml";
import { IqcMcpClient, dockerInspect, readAccessYaml, restartLucy, sqliteQuery, writeAccessYaml } from "./iqc-driver-lib.mjs";
import { setUserWorkloadClass } from "./iqc-fixture-control.mjs";

const CAP = "131072";
const FIELD = "LUCY_MCP_UPSTREAM_BODY_MAX_BYTES";

export function verifyControlTarget(d, ctx, capped) {
  const project = ctx.manifest.environment.projectName;
  const labels = d.Config.Labels;
  const ports = d.NetworkSettings.Ports;
  const bound = (key, url) => ports[key]?.length === 1 && ports[key][0].HostIp === "127.0.0.1"
    && url === "http://127.0.0.1:" + ports[key][0].HostPort;
  const volume = d.Mounts.find(m => m.Destination === "/data/lucy");
  const cap = d.Config.Env.find(value => value.startsWith(FIELD + "="));
  if (!/^lucy-(trace|iqc)-[a-z0-9-]+$/.test(project) || labels["com.docker.compose.project"] !== project
    || labels["com.docker.compose.service"] !== "lucy" || d.Image !== ctx.manifest.candidate?.imageDigest
    || volume?.Type !== "volume" || volume.Name !== project + "_lucy-demo-data"
    || !bound("5174/tcp", ctx.webuiUrl) || !bound("7879/tcp", ctx.mcpUrl.replace(/\/mcp$/, ""))
    || cap !== (capped ? FIELD + "=" + CAP : undefined)) throw new Error("iqc_access_control_target_mismatch");
}

export async function runAccessControls(ctx) {
  const { lucyContainer: container, manifest, mcpUrl, webuiUrl, tokens } = ctx;
  const inspect = () => dockerInspect(container);
  const start = inspect();
  verifyControlTarget(start, ctx, false);
  const labels = start.Config.Labels;
  const files = labels["com.docker.compose.project.config_files"].split(",");
  if (files[0] !== resolve("deploy/compose/docker-compose.demo.yml")
    || files.join(",") !== manifest.environment.composeFiles?.map(f => resolve(f)).join(",")
    || start.Config.Image !== process.env.LUCY_IMAGE) throw new Error("iqc_control_compose_mismatch");

  const user = "iqc_v043_id_g";
  const saved = readAccessYaml(container);
  const config = parse(saved);
  if (config.users.find(u => u.id === user)?.workloadClass !== "integration") throw new Error("iqc_control_missing_integration");
  setUserWorkloadClass(config, user, "interactive");
  const sql = (text, args) => sqliteQuery(container, "audit", text, args);
  async function clientFor(label) {
    const client = new IqcMcpClient({ token: tokens[label].token, mcpUrl, label: randomUUID() });
    if ((await client.init()).status !== 200) throw new Error("iqc_control_init_failed");
    return client;
  }
  const query = (client, id, dimensions, limit, tool) => client.call(tool, {
    connectionId: "demo-mysql", measures: ["superstore_orders.total_sales"],
    dimensions: dimensions.map(f => ({ field: "superstore_orders." + f })), limit, question: id
  }, { id });
  const identityRows = id => sql(`SELECT a.call_access_class AS call,t.inquiry_base_access_class AS base,
    t.inquiry_access_class AS current FROM access_log a JOIN conversation_turns t ON t.turn_id=a.lucy_turn_id
    WHERE a.request_id=? AND a.user_id=? AND a.outcome='ok'`, [id,user]);
  async function identity(id) {
    const r = await query(await clientFor("ID-G"), id, ["order_year"], 5, "lucy_query");
    const rows = identityRows(id);
    if (r.status !== 200 || r.payload.isError || !r.payload.parsed?.rows?.length || rows.length !== 1) return null;
    return rows[0];
  }
  async function reload(text) {
    writeAccessYaml(container, text);
    if (!(await restartLucy(container, webuiUrl)).ok) throw new Error("iqc_identity_restart_failed");
    verifyControlTarget(inspect(), ctx, false);
  }
  const first = randomUUID();
  const flip = { before: await identity(first) };
  try {
    await reload(stringify(config, { lineWidth: 0 }));
    flip.after = await identity(randomUUID());
    flip.previous = identityRows(first);
  } finally {
    await reload(saved);
  }
  flip.originalRestored = readAccessYaml(container) === saved;
  flip.restored = await identity(randomUUID());

  async function switchCap(capped) {
    const args = files.flatMap(f => ["-f", f]);
    if (capped) args.push("-f", "-");
    // Keep the event loop running so closed connections from the previous
    // container leave the HTTP pool before the next MCP initialization.
    await new Promise((resolve, reject) => {
      const child = spawn("docker", ["compose", ...args, "-p", manifest.environment.projectName,
        "up", "--no-build", "--no-deps", "-d", "--wait", "--wait-timeout", "150", "lucy"],
        { stdio: ["pipe", "ignore", "ignore"], timeout: 180000 });
      child.on("error", reject);
      child.stdin.on("error", reject);
      child.on("close", code => code === 0 ? resolve() : reject(new Error("iqc_control_compose_failed")));
      child.stdin.end(capped ? JSON.stringify({ services: { lucy: { environment: { [FIELD]: CAP } } } }) : "");
    });
    verifyControlTarget(inspect(), ctx, capped);
  }
  async function buffer() {
    const batch = [];
    for (const label of ["ID-I", "ID-P"]) {
      const client = await clientFor(label);
      if (!(await client.listTools()).names.includes("data_query_run")) throw new Error("iqc_control_tool_missing");
      for (const limit of [1000, 5]) {
        const id = randomUUID();
        const r = await query(client, id, ["row_id","customer_name","product_name","order_id","region","province","city"],
          limit, "data_query_run");
        const row = sql(`SELECT a.outcome,a.call_access_class AS cls,a.eval_mark AS marked,
          a.error_detail='response_too_large' AS limited,t.inquiry_base_access_class AS base,t.inquiry_access_class AS current
          FROM access_log a LEFT JOIN conversation_turns t ON t.turn_id=a.lucy_turn_id WHERE a.request_id=?`, [id]);
        batch.push({ label, limit, http:r.status, isError:r.payload.isError,
          oversize:r.json?.result?.data?.reason === "response_too_large", count:r.payload.parsed?.rows?.length, row });
      }
    }
    return batch;
  }
  const result = { flip, capBytes:Number(CAP), before:await buffer() };
  try {
    await switchCap(true);
    result.capped = await buffer();
  } finally {
    await switchCap(false);
  }
  result.restored = await buffer();
  return result;
}
