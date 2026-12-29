import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it, vi } from "vitest";
import { buildSourceMapFromParsed } from "./acl.js";
import { makeRegistry } from "../modules/data-modeling/__tests__/managed-fixtures.js";

it("excludes dedicated and aliased connections before ordinary role expansion, even with intake off", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "managed-acl-"));
  try {
    const path = join(root, "bindings.json");
    const registry = makeRegistry();
    const id = registry.registrations[0].connection_id;
    const entries = [id.toUpperCase(),"Alternate","ordinary"].map(connection => ({
      relative: connection + "/_schema/test.yaml", parsed: { tables: { orders: { table:"test.orders" } } }
    }));
    await writeFile(path, JSON.stringify({ registry, reviewers:[], intake:false, aliases:{alternate:id} }), {mode:0o600});
    vi.stubEnv("LUCY_MANAGED_BATCH_REGISTRY",path);
    const state = await buildSourceMapFromParsed(entries, 1);
    expect([...state.forward.values()].map(e=>e.connectionId)).toEqual(["ordinary"]);
    expect(state.reverse.size).toBe(1);
    await writeFile(path, "{}");
    await expect(buildSourceMapFromParsed(entries, 1)).rejects.toThrow();
    vi.stubEnv("LUCY_MANAGED_BATCH_REGISTRY","");
    expect((await buildSourceMapFromParsed(entries,2)).forward.size).toBe(3);
  } finally {
    vi.unstubAllEnvs();
    await rm(root, {recursive:true,force:true});
  }
});
