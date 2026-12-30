import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const saved = { root: process.env.KTX_PROJECT_ROOT, content: process.env.LUCY_CONTENT_ROOT };
let root: string;
let dir: string;

beforeEach(async () => {
  vi.resetModules();
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-reload-shared-parse-"));
  dir = path.join(root, "semantic-layer", "demo", "_schema");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), "connections:\n  demo:\n    schemas: [s1, s2, s3]\n    enabled_tables: []\n");
  process.env.KTX_PROJECT_ROOT = root;
  process.env.LUCY_CONTENT_ROOT = ".";
});

afterEach(async () => {
  for (const [key, value] of [["KTX_PROJECT_ROOT", saved.root], ["LUCY_CONTENT_ROOT", saved.content]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(root, { recursive: true, force: true });
});

it("parses each manifest once so the policy commit reuses the resident parse", async () => {
  const text = "tables:\n  orders:\n    table: s1.orders\n  people: {}\n";
  const file = path.join(dir, "s1.yaml");
  await writeFile(file, text);
  const { reloadCatalog } = await import("../catalog-reload");
  const { residentCatalogYamlByDigest } = await import("../catalog-yaml-cache");

  const run = await reloadCatalog(root);

  expect(run.tables).toBe(2);
  const digest = createHash("sha256").update(text).digest("hex");
  expect(await residentCatalogYamlByDigest(file, digest)).toMatchObject({ tables: { orders: { table: "s1.orders" } } });
});

it("keeps empty and invalid manifests as parse failures", async () => {
  await writeFile(path.join(dir, "s1.yaml"), "");
  await writeFile(path.join(dir, "s2.yaml"), ":\n: not valid yaml : [\n");
  await writeFile(path.join(dir, "s3.yaml"), "# only a comment\n");
  const { reloadCatalog } = await import("../catalog-reload");

  const run = await reloadCatalog(root);

  const failed = run.warnings.filter((w) => w.code === "MANIFEST_PARSE_FAILED").map((w) => w.schema).sort();
  expect(failed).toEqual(["s1", "s2"]);
  expect(run.warnings.some((w) => w.code === "SCHEMA_MANIFEST_EMPTY" && w.schema === "s3")).toBe(true);
});

it("shares frozen parser facts only for the same project, generation, file and verified bytes", async () => {
  const { parseVerifiedDetailManifest } = await import("../catalog-yaml-cache");
  const file = "semantic-layer/demo/_schema/test.yaml";
  const a = Buffer.from("tables: {orders: {table: a}}");
  const b = Buffer.from("tables: {orders: {table: b}}");
  const first = await parseVerifiedDetailManifest(root, file, "r1", a) as { tables: { orders: object } };
  expect(Object.isFrozen(first.tables.orders)).toBe(true);
  expect(await parseVerifiedDetailManifest(root, file, "r1", Buffer.from(a))).toBe(first);
  expect(await parseVerifiedDetailManifest(root + "2", file, "r1", a)).not.toBe(first);
  expect(await parseVerifiedDetailManifest(root, file + "2", "r1", a)).not.toBe(first);
  expect(await parseVerifiedDetailManifest(root, file, "r2", a)).not.toBe(first);
  expect(await parseVerifiedDetailManifest(root, file, "r2", b)).toEqual({ tables: { orders: { table: "b" } } });
  await expect(parseVerifiedDetailManifest(root, file, "r2", Buffer.from("tables: ["))).rejects.toThrow();
});
