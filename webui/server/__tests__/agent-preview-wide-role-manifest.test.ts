import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const manifestParses = vi.hoisted(() => ({ count: 0 }));
vi.mock("yaml", async (importOriginal) => {
  const orig = await importOriginal<typeof import("yaml")>();
  return {
    ...orig,
    parseDocument: vi.fn((...args: Parameters<typeof orig.parseDocument>) => {
      if (typeof args[0] === "string" && args[0].startsWith("tables:\n")) manifestParses.count += 1;
      return orig.parseDocument(...args);
    })
  };
});

const CONN = "uat_t3m_scale";
const DB = "uat_scale_mysql";
const TABLES = Array.from({ length: 300 }, (_, i) => `t_${String(i + 1).padStart(5, "0")}`);
const SCOPED = TABLES.slice(0, 200);

let projectRoot: string;
let prevRoot: string | undefined;

async function makeProject() {
  const root = await mkdtemp(path.join(os.tmpdir(), "req0172-wide-manifest-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", CONN, "_schema"), { recursive: true });
  await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
  await writeFile(
    path.join(root, "ktx.yaml"),
    `connections:\n  ${CONN}:\n    driver: mysql\n    enabled_tables:\n${TABLES.map((t) => `      - ${DB}.${t}`).join("\n")}\n`,
    "utf8"
  );
  await writeFile(
    path.join(root, "semantic-layer", CONN, "_schema", `${DB}.yaml`),
    "tables:\n" + TABLES.map((t) => `  ${t}:\n    table: ${DB}.${t}\n    columns:\n      - name: c0\n      - name: c1\n`).join(""),
    "utf8"
  );
  await writeFile(
    path.join(root, "webui", "config", "access.yaml"),
    `roles:
  wide:
    permission_model_version: 2
    allow:
      connections:
        - ${CONN}
      tableSelectors:
        - connection: ${CONN}
          schema: ${DB}
          names:
${SCOPED.map((t) => `            - ${t}`).join("\n")}
          row_access: scoped
          row_policy:
            predicates:
              - field: c0
                op: eq
                value: 1
        - connection: ${CONN}
          schema: ${DB}
          names:
${TABLES.slice(SCOPED.length).map((t) => `            - ${t}`).join("\n")}
          row_access: all
      tools:
        - lucy_query
users:
  - id: bound
    name: Bound
    enabled: true
    tokens: []
    roles:
      - wide
defaults:
  deny_tools:
    - lucy_admin
`,
    "utf8"
  );
  return root;
}

beforeEach(async () => {
  projectRoot = await makeProject();
  prevRoot = process.env.KTX_PROJECT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  manifestParses.count = 0;
});

afterEach(async () => {
  if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = prevRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0172 v1.2 T5 — Agent preview of a wide Role", () => {
  it("parses the shared Schema Manifest a bounded number of times, not once per scoped table", async () => {
    const { previewAgentPermissionsForAdmin } = await import("../proxy/acl.js");
    const result = await previewAgentPermissionsForAdmin({
      id: "bound",
      name: "Bound",
      enabled: true,
      tokens: [],
      roles: ["wide"]
    });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) return;
    expect(result.permissions.sources).toHaveLength(TABLES.length);
    const scoped = result.permissions.capabilities.filter((capability) => capability.rowGrant.kind === "scoped");
    expect(new Set(scoped.map((capability) => capability.sourceName))).toEqual(new Set(SCOPED));
    // Source map build + one read per resolved manifest file in the request phase.
    expect(manifestParses.count).toBeGreaterThan(0);
    expect(manifestParses.count).toBeLessThanOrEqual(3);
  });

  it("resolves the bound Agent's permissions after commit without one manifest parse per scoped table", async () => {
    const { resolveEffectivePermissionsForAdmin } = await import("../proxy/acl.js");
    const result = await resolveEffectivePermissionsForAdmin("bound");
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) return;
    const scoped = result.permissions.capabilities.filter((capability) => capability.rowGrant.kind === "scoped");
    expect(new Set(scoped.map((capability) => capability.sourceName))).toEqual(new Set(SCOPED));
    expect(manifestParses.count).toBeGreaterThan(0);
    expect(manifestParses.count).toBeLessThanOrEqual(3);
  });

  it("stays inside the WRC01 reference budget (wall ≤ 3 s, heapDelta ≤ 60 MiB) for one wide-Role dryRun preview", async () => {
    const { previewAgentPermissionsForAdmin } = await import("../proxy/acl.js");
    const user = { id: "bound", name: "Bound", enabled: true, tokens: [], roles: ["wide"] };
    const heapBefore = process.memoryUsage().heapUsed;
    const started = performance.now();
    const result = await previewAgentPermissionsForAdmin(user);
    const wallMs = performance.now() - started;
    const heapDeltaMiB = (process.memoryUsage().heapUsed - heapBefore) / (1024 * 1024);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(wallMs, `wall=${Math.round(wallMs)}ms heapDelta=${heapDeltaMiB.toFixed(1)}MiB`).toBeLessThanOrEqual(3_000);
    expect(heapDeltaMiB, `wall=${Math.round(wallMs)}ms heapDelta=${heapDeltaMiB.toFixed(1)}MiB`).toBeLessThanOrEqual(60);
  });
});
