#!/usr/bin/env node
/**
 * REQ-0219 fixture DBL：隔离库实际执行语句的独立 oracle 采集器（docker exec 友好）。
 *
 * 子命令：
 *   enable    SET GLOBAL log_output='TABLE', general_log=ON（隔离库专用；会记录所有连接的语句）
 *   mark      记录采集起点（stdout 输出 ISO 时间戳 + 当前 general_log 最大 event_time）
 *   collect   读取 mysql.general_log 中 command_type='Query'|'Execute' 且 event_time >= --since 的语句，
 *             输出 JSON：每条含 sql、bytes（UTF-8 字节数）、sha256；--grep 子串过滤；--exclude-self 默认开启
 *   ps        回退路径：读 performance_schema.events_statements_history_long（需 consumer 已开启）
 *   disable   SET GLOBAL general_log=OFF
 *   lucy      抓 Lucy 容器日志（Hive 桥日志；IOR_LUCY_CONTAINER，默认 lucy-demo-lucy-1），参数同 hive
 *   hive      转调 ior-hive-log-tail.mjs 抓 HS2 日志（透传 --since/--until/--grep）
 *   all       collect + hive 合并写入一个 JSON（--out）
 *
 * 环境变量：
 *   IOR_MYSQL_CONTAINER  默认 lucy-uat-mysql
 *   IOR_MYSQL_USER       默认 root
 *   IOR_MYSQL_PASSWORD   默认空（经 MYSQL_PWD 传给容器，不进命令行参数）
 *   IOR_HIVE_CONTAINER   默认 lucy-uat-hive-hs2
 *   IOR_LUCY_CONTAINER   默认 lucy-demo-lucy-1
 *
 * 示例：
 *   node scripts/uat/ior-dbl-collect.mjs enable
 *   SINCE=$(date -u +"%Y-%m-%d %H:%M:%S")   # 注意：MySQL 容器时区默认 UTC；必要时加 --tz
 *   ...运行 UAT 问询...
 *   node scripts/uat/ior-dbl-collect.mjs collect --since "$SINCE" --grep superstore_orders --out inbox/dbl.json
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { collectHiveLogs } from "./ior-hive-log-tail.mjs";

const MARKER = "/*ior-dbl-self*/";

export function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function decodeRows(tsv, { grep, excludeSelf = true } = {}) {
  const out = [];
  for (const line of tsv.split("\n")) {
    if (!line.trim()) continue;
    const [eventTime, userHost, commandType, hex] = line.split("\t");
    if (hex === undefined) continue;
    const sql = Buffer.from(hex, "hex").toString("utf8");
    if (excludeSelf && sql.includes("ior-dbl-self")) continue;
    if (grep && !sql.includes(grep)) continue;
    out.push({
      eventTime,
      userHost,
      commandType,
      sql,
      bytes: Buffer.byteLength(sql, "utf8"),
      sha256: sha256Hex(sql)
    });
  }
  return out;
}

export function mysqlExec({ container, user, password, sql, run = execFileSync }) {
  const args = ["exec", "-i"];
  if (password) args.push("-e", `MYSQL_PWD=${password}`);
  args.push(container, "mysql", `-u${user}`, "-B", "-N", "--raw", "-e", `${MARKER} ${sql}`);
  return run("docker", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
}

function cfg() {
  return {
    container: process.env.IOR_MYSQL_CONTAINER || "lucy-uat-mysql",
    user: process.env.IOR_MYSQL_USER || "root",
    password: process.env.IOR_MYSQL_PASSWORD || ""
  };
}

function parseArgs(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k.startsWith("--")) {
      const key = k.slice(2);
      if (key === "include-self") o.includeSelf = true;
      else o[key] = argv[++i];
    } else o._.push(k);
  }
  return o;
}

function generalLogSql(since) {
  const where = since ? `AND event_time >= '${since.replace(/'/g, "")}'` : "";
  return (
    "SELECT event_time, user_host, CONVERT(command_type USING utf8mb4), HEX(argument) " +
    "FROM mysql.general_log WHERE command_type IN ('Query','Execute') " +
    `${where} ORDER BY event_time`
  );
}

function psSql(limit) {
  return `SELECT NOW(), CURRENT_USER(), 'Query', HEX(SQL_TEXT) FROM performance_schema.events_statements_history_long ORDER BY TIMER_START DESC LIMIT ${Number(limit) || 500}`;
}

export function collectMysql(a, deps = cfg()) {
  const sql = a.source === "ps" ? psSql(a.limit) : generalLogSql(a.since);
  const tsv = mysqlExec({ ...deps, sql });
  return decodeRows(tsv, { grep: a.grep, excludeSelf: !a.includeSelf });
}

function emit(obj, out) {
  const text = JSON.stringify(obj, null, 2);
  if (out) writeFileSync(out, text);
  else console.log(text);
}

function main(argv) {
  const a = parseArgs(argv);
  const cmd = a._[0];
  const c = cfg();
  switch (cmd) {
    case "enable":
      mysqlExec({ ...c, sql: "SET GLOBAL log_output='TABLE'; SET GLOBAL general_log='ON'" });
      console.log(JSON.stringify({ general_log: "ON", container: c.container }));
      break;
    case "disable":
      mysqlExec({ ...c, sql: "SET GLOBAL general_log='OFF'" });
      console.log(JSON.stringify({ general_log: "OFF", container: c.container }));
      break;
    case "mark":
      console.log(mysqlExec({ ...c, sql: "SELECT DATE_FORMAT(NOW(6),'%Y-%m-%d %H:%i:%s.%f')" }).trim());
      break;
    case "collect":
      emit({ container: c.container, since: a.since || null, statements: collectMysql(a, c) }, a.out);
      break;
    case "ps":
      emit({ container: c.container, statements: collectMysql({ ...a, source: "ps" }, c) }, a.out);
      break;
    case "hive":
      emit(collectHiveLogs({ container: process.env.IOR_HIVE_CONTAINER || "lucy-uat-hive-hs2", since: a.since, until: a.until, grep: a.grep }), a.out);
      break;
    case "lucy":
      emit(collectHiveLogs({ container: process.env.IOR_LUCY_CONTAINER || "lucy-demo-lucy-1", since: a.since, until: a.until, grep: a.grep }), a.out);
      break;
    case "all":
      emit(
        {
          mysql: { container: c.container, since: a.since || null, statements: collectMysql(a, c) },
          hive: collectHiveLogs({ container: process.env.IOR_HIVE_CONTAINER || "lucy-uat-hive-hs2", since: a["hive-since"], until: a.until, grep: a["hive-grep"] || a.grep })
        },
        a.out
      );
      break;
    default:
      console.error("usage: ior-dbl-collect.mjs enable|mark|collect|ps|disable|hive|lucy|all [--since TS] [--grep S] [--out F]");
      process.exit(2);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) main(process.argv.slice(2));
