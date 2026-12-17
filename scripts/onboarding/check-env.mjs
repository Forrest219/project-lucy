#!/usr/bin/env node
/**
 * project-lucy 新人开发环境自检。
 *
 * 只读检查，不修改任何文件；每个阻塞项都给出可复制的修复命令。
 * 环境问题（权限、镜像源、CLT 收据）不写死进仓库配置，只在这里检测并提示。
 *
 * 用法：
 *   npm run onboarding:check
 *   node scripts/onboarding/check-env.mjs
 *
 * 退出码：0 = 无阻塞项；1 = 有 FAIL；2 = 脚本自身异常。
 */

import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const results = [];
const pass = (title, detail) => results.push({ level: "PASS", title, detail });
const info = (title, detail) => results.push({ level: "INFO", title, detail });
const warn = (title, detail, fix) => results.push({ level: "WARN", title, detail, fix });
const fail = (title, detail, fix) => results.push({ level: "FAIL", title, detail, fix });

function run(cmd, args = [], options = {}) {
  return spawnSync(cmd, args, { encoding: "utf8", cwd: repoRoot, ...options });
}

function readJson(relPath) {
  try {
    return JSON.parse(readFileSync(path.join(repoRoot, relPath), "utf8"));
  } catch {
    return null;
  }
}

function pinnedNodeMajor() {
  const nvmrc = path.join(repoRoot, ".nvmrc");
  if (existsSync(nvmrc)) {
    const value = readFileSync(nvmrc, "utf8").trim().replace(/^v/, "");
    const major = Number.parseInt(value, 10);
    if (Number.isInteger(major)) return { major, source: ".nvmrc" };
  }
  const range = readJson("package.json")?.engines?.node;
  const major = Number.parseInt(String(range ?? "").match(/\d+/)?.[0] ?? "", 10);
  return Number.isInteger(major) ? { major, source: "package.json engines" } : null;
}

function pinnedKtxVersion() {
  try {
    const dockerfile = readFileSync(path.join(repoRoot, "Dockerfile"), "utf8");
    return dockerfile.match(/^ARG KTX_VERSION=(\S+)$/m)?.[1] ?? null;
  } catch {
    return null;
  }
}

function isWritable(dir) {
  try {
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function checkNode() {
  const current = process.versions.node;
  const major = Number.parseInt(current.split(".")[0], 10);
  const pin = pinnedNodeMajor();
  if (!pin) {
    info("Node.js", `v${current}（仓库未声明版本）`);
    return;
  }
  if (major < pin.major) {
    fail(
      "Node.js",
      `v${current}，低于要求的 ${pin.major}（来源：${pin.source}）`,
      `nvm install ${pin.major} && nvm use ${pin.major}`
    );
    return;
  }
  if (major !== pin.major) {
    warn(
      "Node.js",
      `v${current}，仓库钉的是 ${pin.major}（来源：${pin.source}）`,
      `nvm install ${pin.major} && nvm use ${pin.major}；Docker 与 CI 均按 ${pin.major} 验证`
    );
    return;
  }
  pass("Node.js", `v${current}（与 ${pin.source} 一致）`);
}

function checkInstalls() {
  const missing = ["node_modules", "webui/node_modules"].filter(
    (rel) => !existsSync(path.join(repoRoot, rel))
  );
  if (missing.length > 0) {
    warn("依赖安装", `缺少 ${missing.join("、")}`, "npm ci && (cd webui && npm ci)");
    return;
  }
  pass("依赖安装", "根目录与 webui 的 node_modules 已就位");
}

function checkNpmCache() {
  const configured = process.env.npm_config_cache;
  const result = run("npm", ["config", "get", "cache"]);
  const cacheDir = (configured || (result.status === 0 ? result.stdout.trim() : "")).trim();
  if (!cacheDir) {
    warn(
      "npm 缓存目录",
      "无法读取 npm config cache",
      'export npm_config_cache="$HOME/.npm-cache"'
    );
    return;
  }

  const prebuilds = path.join(cacheDir, "_prebuilds");
  const blocking = [cacheDir, prebuilds].filter(
    (dir) => existsSync(dir) && !isWritable(dir)
  );
  if (blocking.length === 0) {
    pass("npm 缓存目录", `${cacheDir} 可写`);
    return;
  }

  const owners = blocking.map((dir) => {
    const { uid } = statSync(dir);
    const self = typeof process.getuid === "function" ? `，当前 uid ${process.getuid()}` : "";
    return `${dir}（uid ${uid}${self}）`;
  });
  fail(
    "npm 缓存目录不可写",
    owners.join("；"),
    `sudo chown -R $(id -u):$(id -g) "${prebuilds}"；或 export npm_config_cache="$HOME/.npm-cache" 后重跑 npm ci`
  );
}

function checkXcode() {
  if (process.platform !== "darwin") {
    info("Xcode CLT", "非 macOS，跳过");
    return;
  }
  const select = run("xcode-select", ["-p"]);
  if (select.status !== 0) {
    fail("Xcode CLT", "未找到 Command Line Tools", "xcode-select --install");
    return;
  }
  const receipts = ["com.apple.pkg.CLTools_Executables", "com.apple.pkg.DeveloperToolsCLI"];
  const missing = receipts.filter((pkg) => run("pkgutil", ["--pkg-info", pkg]).status !== 0);
  if (missing.length === receipts.length) {
    fail(
      "Xcode CLT 收据缺失",
      `${select.stdout.trim()} 存在，但 pkgutil 查不到收据；源码编译会报 No receipt`,
      "sudo rm -rf /Library/Developer/CommandLineTools && xcode-select --install"
    );
    return;
  }
  pass("Xcode CLT", select.stdout.trim());
}

function checkKtx() {
  const pinned = pinnedKtxVersion();
  const result = run("ktx", ["--version"]);
  if (result.error?.code === "ENOENT" || (result.status !== 0 && !result.stdout)) {
    fail(
      "KTX CLI",
      "宿主未安装 ktx",
      pinned
        ? `npm install -g @kaelio/ktx@${pinned}（国内镜像报 ETARGET 时加 --registry=https://registry.npmjs.org）`
        : "npm install -g @kaelio/ktx@<Dockerfile 的 ARG KTX_VERSION>"
    );
    return;
  }
  const host = result.stdout.match(/(\d+\.\d+\.\d+)/)?.[1] ?? result.stdout.trim();
  if (pinned && host !== pinned) {
    fail(
      "KTX CLI 版本不一致",
      `宿主 ${host}，镜像钉 ${pinned}`,
      `npm install -g @kaelio/ktx@${pinned}（国内镜像报 ETARGET 时加 --registry=https://registry.npmjs.org）`
    );
    return;
  }
  pass("KTX CLI", pinned ? `${host}（与 Dockerfile 一致）` : host);
}

function checkDocker() {
  const docker = run("docker", ["--version"]);
  if (docker.status !== 0) {
    warn("Docker", "未检测到 docker", "安装 Docker Desktop（demo／UAT 需要；纯代码开发可后置）");
    return;
  }
  const compose = run("docker", ["compose", "version"]);
  if (compose.status !== 0) {
    warn("Docker Compose", "未检测到 docker compose", "升级到带 Compose v2 的 Docker Desktop");
    return;
  }
  const daemon = run("docker", ["info", "--format", "{{.ServerVersion}}"], { timeout: 15000 });
  if (daemon.status !== 0) {
    warn("Docker daemon", "CLI 存在但 daemon 不可达", "启动 Docker Desktop 后重试");
    return;
  }
  pass("Docker", `${docker.stdout.trim()} / ${compose.stdout.trim()}`);
}

function checkPrivateFiles() {
  const missing = ["ktx.yaml", "webui/config/access.yaml"].filter(
    (rel) => !existsSync(path.join(repoRoot, rel))
  );
  if (missing.length > 0) {
    warn(
      "私有配置",
      `缺少 ${missing.join("、")}`,
      "cp ktx.yaml.example ktx.yaml && cp webui/config/access.yaml.example webui/config/access.yaml"
    );
  } else {
    pass("私有配置", "ktx.yaml / access.yaml 已就位（内容未检查，勿提交）");
  }

  if (!existsSync(path.join(repoRoot, ".ktx/secrets"))) {
    warn(
      "密钥目录",
      "缺少 .ktx/secrets/",
      "mkdir -p .ktx/secrets && echo '<password>' > .ktx/secrets/<connection>-password"
    );
  }
}

function main() {
  console.log("project-lucy 开发环境自检（只读，不改文件）\n");
  checkNode();
  checkInstalls();
  checkNpmCache();
  checkXcode();
  checkKtx();
  checkDocker();
  checkPrivateFiles();

  for (const item of results) {
    console.log(`[${item.level}] ${item.title}${item.detail ? `：${item.detail}` : ""}`);
    if (item.fix) console.log(`       → ${item.fix}`);
  }

  const counts = results.reduce(
    (acc, item) => ({ ...acc, [item.level]: (acc[item.level] ?? 0) + 1 }),
    {}
  );
  const failed = counts.FAIL ?? 0;
  console.log(
    `\n结果：${counts.PASS ?? 0} 通过 / ${counts.WARN ?? 0} 告警 / ${failed} 失败`
  );
  if (failed > 0) {
    console.log("先按上面的修复命令处理 FAIL，再重跑 npm run onboarding:check。");
    process.exitCode = 1;
  }
}

try {
  main();
} catch (error) {
  console.error(`[onboarding:check] 自检脚本异常：${error?.stack ?? error}`);
  process.exitCode = 2;
}
