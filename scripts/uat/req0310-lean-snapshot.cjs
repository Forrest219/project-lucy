// Pipe into node inside the RS-05 disposable stack. Whitelist only non-sensitive fields.
const fs = require("node:fs");
const root = "/data/lucy/.ktx-ui/";
function read(name, keys) {
  if (!fs.existsSync(root + name)) return null;
  const value = JSON.parse(fs.readFileSync(root + name, "utf8"));
  return Object.fromEntries(keys.split(" ").map(k => [k, value[k]]));
}
const hb = "processRunId batch generation pid startedAt updatedAt cleanExit";
const exits = fs.existsSync(root + "runtime-exits") ? fs.readdirSync(root + "runtime-exits").sort()
  .filter(k => /^\d+-\d+-\d+\.\d{9}\.(fatal|parent)\.json$/.test(k)).map(k => {
    const name = "runtime-exits/" + k;
    const stat = fs.statSync(root + name);
    return { ...read(name, "batch generation pid tsMs kind status action parentSignal origin"),
      mode: (stat.mode & 0o777).toString(8), bytes: stat.size,
      leaked: fs.readFileSync(root + name, "utf8").includes("rs-lean-sentinel") };
  }) : [];
console.log(JSON.stringify({ at: new Date().toISOString(), node: process.version,
  current: read("runtime-heartbeat.json", hb), previous: read("runtime-heartbeat.prev.json", hb),
  budget: read("webui-replace-budget.json", "attempts lastPid lastReason nextAllowedAtMs"), exits }));
