/**
 * REQ-0161 TB-161-D — `scripts/uat/seed-lcr07c-fixtures.sh` 夹具脚本合同单测。
 *
 * 通过注入无网络的 `curl` 替身执行真实脚本，捕获全部 `POST /api/admin/roles` 与
 * `POST /api/admin/agents` 载荷并直接送入 `CONTROL_PLANE_TOOLS`、
 * `roleSetHasControlPlaneWriteBinding` 与 `isFirstControlPlaneWriteGrantTransition`
 * 核对 §5.2.1 语义（防止诸如概念写误填 `semantic` 资产种类导致夹具不构成有效写权）：
 * 1. `uat_07c_concepts_write` 构成有效控制面写权，扩加 `uat_07c_wave1_role` 不触发首次转换；
 * 2. `uat_07c_concepts_readonly` 仅概念只读不构成写权，扩加 `uat_07c_wave1_role` 必须触发首次转换；
 * 3. `uat_07c_wave1_role` 的工具、资产种类与 `CONTROL_PLANE_TOOLS` 精确对齐，精确绑定 `CONNECTION` 无通配；
 * 4. 支持 `LUCY_UAT_CONNECTION` 与 `LUCY_UAT_READONLY_ROLE` 覆盖；
 * 5. HTTP 非 200 时脚本立即非零退出，不静默吞错。
 */
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getOpsToolSpec } from "../ops/control-plane.js";
import type { OpsAccessConfigLike, OpsGrant } from "../ops/ops-grants.js";
import {
  isFirstControlPlaneWriteGrantTransition,
  roleSetHasControlPlaneWriteBinding
} from "../admin/req0161-first-grant.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SCRIPT_PATH = path.join(REPO_ROOT, "scripts/uat/seed-lcr07c-fixtures.sh");

interface RecordedCall {
  url: string;
  body: Record<string, unknown>;
}

let tempDir: string;
let fakeBinDir: string;
let callsFile: string;
let outDir: string;

async function writeFakeCurl(httpCode = "200"): Promise<void> {
  const curlStub = `#!/usr/bin/env bash
set -euo pipefail
OUT_FILE=""
DATA=""
URL=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    -o) OUT_FILE="$2"; shift 2 ;;
    -d) DATA="$2"; shift 2 ;;
    -w|-X|-H) shift 2 ;;
    -sS) shift ;;
    http://*|https://*) URL="$1"; shift ;;
    *) shift ;;
  esac
done
CALLS_FILE="${callsFile}" URL="$URL" DATA="$DATA" node -e '
  const fs = require("node:fs");
  const entry = { url: process.env.URL, body: JSON.parse(process.env.DATA) };
  fs.appendFileSync(process.env.CALLS_FILE, JSON.stringify(entry) + "\\n");
'
if [[ -n "$OUT_FILE" ]]; then
  printf '{"ok":true}\\n' > "$OUT_FILE"
fi
printf '%s' "${httpCode}"
`;
  const curlPath = path.join(fakeBinDir, "curl");
  await writeFile(curlPath, curlStub, "utf8");
  await chmod(curlPath, 0o755);
}

async function readRecordedCalls(): Promise<RecordedCall[]> {
  const raw = await readFile(callsFile, "utf8");
  return raw
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as RecordedCall);
}

beforeEach(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), "lucy-seed-lcr07c-"));
  fakeBinDir = path.join(tempDir, "bin");
  outDir = path.join(tempDir, "out");
  callsFile = path.join(tempDir, "calls.jsonl");
  await mkdir(fakeBinDir, { recursive: true });
  await writeFakeCurl("200");
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

describe("REQ-0161 TB-161-D — seed-lcr07c-fixtures.sh contract", () => {
  it("passes bash -n syntax check", () => {
    execFileSync("bash", ["-n", SCRIPT_PATH], { encoding: "utf8" });
  });

  it("seeds valid §5.2.1 concept-write, concept-readonly control, and Wave-1 roles + agents and writes manifest", async () => {
    execFileSync("bash", [SCRIPT_PATH, outDir], {
      env: {
        ...process.env,
        PATH: `${fakeBinDir}:/usr/local/bin:${process.env.PATH ?? "/usr/bin:/bin"}`,
        LUCY_UAT_BASE_URL: "http://127.0.0.1:55177",
        LUCY_UAT_ADMIN_TOKEN: "lucy_session=owner-test",
        LUCY_UAT_MCP_URL: "http://127.0.0.1:57881/mcp",
        LUCY_UAT_CONNECTION: "custom-mysql",
        LUCY_UAT_READONLY_ROLE: "demo_readonly"
      },
      encoding: "utf8"
    });

    const calls = await readRecordedCalls();
    const roleCalls = calls.filter((c) => c.url.endsWith("/api/admin/roles"));
    const agentCalls = calls.filter((c) => c.url.endsWith("/api/admin/agents"));
    expect(roleCalls).toHaveLength(3);
    expect(agentCalls).toHaveLength(3);

    const rolesConfig: Record<string, { allow?: { ops?: OpsGrant[] } }> = {};
    for (const call of roleCalls) {
      expect(call.body.dryRun).toBe(false);
      const roleId = call.body.roleId as string;
      const role = call.body.role as { allow?: { ops?: OpsGrant[] } };
      rolesConfig[roleId] = role;
    }

    // 1. 概念写角色必须构成有效控制面写权（governance 资产种类），扩加 Wave-1 属扩权（false）。
    const accessConfig: OpsAccessConfigLike = { roles: rolesConfig };
    expect(roleSetHasControlPlaneWriteBinding(accessConfig, ["uat_07c_concepts_write"])).toBe(true);
    expect(
      isFirstControlPlaneWriteGrantTransition({
        previousConfig: accessConfig,
        previousRoleIds: ["uat_07c_concepts_write"],
        candidateConfig: accessConfig,
        candidateRoleIds: ["uat_07c_concepts_write", "uat_07c_wave1_role"]
      })
    ).toBe(false);

    // 2. 仅概念只读对照角色不构成写权，扩加 Wave-1 必须判定为首次获写（true）。
    expect(roleSetHasControlPlaneWriteBinding(accessConfig, ["uat_07c_concepts_readonly"])).toBe(false);
    expect(
      isFirstControlPlaneWriteGrantTransition({
        previousConfig: accessConfig,
        previousRoleIds: ["uat_07c_concepts_readonly"],
        candidateConfig: accessConfig,
        candidateRoleIds: ["uat_07c_concepts_readonly", "uat_07c_wave1_role"]
      })
    ).toBe(true);

    // 3. Wave-1 角色两条 grant 与 CONTROL_PLANE_TOOLS 精确匹配，精确绑定 custom-mysql，无 "*"。
    const wave1Ops = rolesConfig.uat_07c_wave1_role?.allow?.ops ?? [];
    expect(wave1Ops).toHaveLength(2);
    for (const grant of wave1Ops) {
      expect(grant.tools).toHaveLength(1);
      const spec = getOpsToolSpec(grant.tools[0]);
      expect(spec?.write).toBe(true);
      expect(spec?.connectionScoped).toBe(true);
      expect(grant.asset_kinds).toEqual(spec?.managedAssetKinds);
      expect(grant.connections).toEqual(["custom-mysql"]);
      expect(grant.connections).not.toContain("*");
    }

    // 4. Agent 角色绑定（含 LUCY_UAT_READONLY_ROLE 覆盖）。
    const agentsById = new Map(
      agentCalls.map((c) => {
        expect(c.body.dryRun).toBe(false);
        const agent = c.body.agent as { id: string; roles: string[] };
        return [agent.id, agent];
      })
    );
    expect(agentsById.get("uat_07c_concept_agent")?.roles).toEqual(["uat_07c_concepts_write"]);
    expect(agentsById.get("uat_07c_concept_readonly_agent")?.roles).toEqual(["uat_07c_concepts_readonly"]);
    expect(agentsById.get("uat_07c_readonly_agent")?.roles).toEqual(["demo_readonly"]);

    // 5. fixture-manifest.json 结构合法且与实际角色／Agent 对齐。
    const manifest = JSON.parse(await readFile(path.join(outDir, "fixture-manifest.json"), "utf8")) as {
      format: string;
      connection: string;
      readonlyRole: string;
      roles: string[];
      agents: string[];
    };
    expect(manifest.format).toBe("lcr07c-fixture-v1");
    expect(manifest.connection).toBe("custom-mysql");
    expect(manifest.readonlyRole).toBe("demo_readonly");
    expect(manifest.roles).toEqual([
      "uat_07c_concepts_write",
      "uat_07c_concepts_readonly",
      "uat_07c_wave1_role"
    ]);
    expect(manifest.agents).toEqual([
      "uat_07c_concept_agent",
      "uat_07c_concept_readonly_agent",
      "uat_07c_readonly_agent"
    ]);
  });

  it("exits non-zero without swallowing errors when Admin API returns non-200", async () => {
    await writeFakeCurl("403");
    let failed = false;
    try {
      execFileSync("bash", [SCRIPT_PATH, outDir], {
        env: {
          ...process.env,
          PATH: `${fakeBinDir}:/usr/local/bin:${process.env.PATH ?? "/usr/bin:/bin"}`,
          LUCY_UAT_BASE_URL: "http://127.0.0.1:55177",
          LUCY_UAT_ADMIN_TOKEN: "lucy_session=operator-denied"
        },
        stdio: "pipe",
        encoding: "utf8"
      });
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);
  });
});
