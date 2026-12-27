#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import process from "node:process";
import {
  PRESERVE_REL_PATHS,
  EmptyVolumeShadowError,
  assertTargetVolumeNotEmptyShadow,
  buildPreserveCheckScript,
  diffPreserveSnapshots,
  parsePreserveSnapshot,
  readLucyVolumeFromResolvedCompose
} from "./upgrade-lucy-lib.mjs";
import { collectBuildSource } from "../release/lucy-build-revision.mjs";

function usage() {
  console.error(`Usage:
  upgrade-lucy-cli.mjs volume-info --compose-file <file> [--compose-file <override>]
  upgrade-lucy-cli.mjs snapshot --volume <fullVolumeName> [--compose-file <file>]
  upgrade-lucy-cli.mjs verify-snapshot --before <text> --after <text>
  upgrade-lucy-cli.mjs build-source --repo-root <dir>`);
  process.exit(2);
}

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        if (key === "compose-file") (flags[key] ??= []).push(next);
        else flags[key] = next;
        i += 1;
      } else {
        flags[key] = "1";
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function runSnapshot(volumeName) {
  const script = buildPreserveCheckScript(PRESERVE_REL_PATHS);
  const result = spawnSync(
    "docker",
    ["run", "--rm", "-v", `${volumeName}:/data/lucy:ro`, "busybox", "sh", "-c", script],
    { encoding: "utf8" }
  );
  if (result.status !== 0) {
    process.stderr.write(result.stderr ?? "");
    process.exit(result.status ?? 1);
  }
  process.stdout.write(result.stdout ?? "");
}

async function runVolumeInfo(composeFiles) {
  // Keep the full config in memory only: its environment can contain credentials.
  const result = spawnSync("docker", ["compose", ...composeFiles.flatMap(file => ["-f", file]),
    "config", "--format", "json"], { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error("unable to resolve compose configuration");
  let doc;
  try { doc = JSON.parse(result.stdout); }
  catch { throw new Error("compose config returned invalid JSON"); }
  const info = readLucyVolumeFromResolvedCompose(doc);
  if (info.kind === "bind") {
    console.log(["bind", "", "", info.source, info.image].join("\n"));
    return;
  }
  const full = info.fullVolumeName;
  try {
    assertTargetVolumeNotEmptyShadow({
      targetVolume: full,
      logicalVolumeName: info.logicalVolumeName
    });
  } catch (err) {
    if (err instanceof EmptyVolumeShadowError) {
      console.error(err.message);
    } else {
      const detail = err instanceof Error ? err.message : String(err);
      console.error(`[lucy-upgrade] failed to inspect named volume ${full}: ${detail}`);
    }
    process.exit(1);
  }
  console.log(["named", info.logicalVolumeName, full, "", info.image].join("\n"));
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const command = positional[0];
  if (!command) usage();

  if (command === "verify-container") {
    const result = spawnSync("docker", ["inspect", flags.container], { encoding: "utf8" });
    if (result.error || result.status !== 0) throw new Error("cannot inspect upgraded container");
    let container;
    try { [container] = JSON.parse(result.stdout); }
    catch { throw new Error("container inspect returned invalid JSON"); }
    if (container.Image !== flags.image) throw new Error("container image differs from built image");
    const mount = container.Mounts?.find(item => item.Destination === "/data/lucy");
    if (flags.volume) {
      if (mount?.Type !== "volume" || mount.Name !== flags.volume) throw new Error("container data volume differs from upgrade target");
    } else if (flags.bind) {
      const normalize = source => process.platform === "darwin" ? source?.replace(/^\/host_mnt(?=\/)/, "") : source;
      if (mount?.Type !== "bind" || normalize(mount.Source) !== normalize(flags.bind)) throw new Error("container data bind differs from upgrade target");
    } else throw new Error("missing upgrade data target");
    if (flags["forbid-source-mounts"] === "1" && container.Mounts?.some(item =>
      item.Destination === "/app" || item.Destination?.startsWith("/app/"))) {
      throw new Error("demo container has an /app source mount; image contents are overridden");
    }
    console.log("[lucy-upgrade] container image/data target verified");
    return;
  }

  if (command === "volume-info") {
    if (!flags["compose-file"]) usage();
    await runVolumeInfo(flags["compose-file"]);
    return;
  }

  if (command === "snapshot") {
    if (!flags.volume) usage();
    runSnapshot(flags.volume);
    return;
  }

  if (command === "build-source") {
    if (!flags["repo-root"]) usage();
    const source = collectBuildSource({ repoRoot: flags["repo-root"] });
    console.log([
      source.productVersion,
      source.gitSha,
      source.gitDirty ? "1" : "0",
      "preview"
    ].join("\n"));
    return;
  }

  if (command === "verify-snapshot") {
    const before = parsePreserveSnapshot(flags.before ?? "");
    const after = parsePreserveSnapshot(flags.after ?? "");
    const { missing, shrunk } = diffPreserveSnapshots(before, after);
    if (missing.length > 0 || shrunk.length > 0) {
      if (missing.length > 0) {
        console.error("[lucy-upgrade] preserve check failed; missing after upgrade:");
        for (const rel of missing) console.error(`  - ${rel}`);
      }
      if (shrunk.length > 0) {
        console.error("[lucy-upgrade] preserve check failed; shrunk after upgrade:");
        for (const item of shrunk) {
          console.error(`  - ${item.rel}: ${item.before} -> ${item.after}`);
        }
      }
      process.exit(1);
    }
    console.log("[lucy-upgrade] preserve check ok");
    return;
  }

  usage();
}

main().catch(error => {
  console.error(`[lucy-upgrade] ${error.message}`);
  process.exitCode = 1;
});
