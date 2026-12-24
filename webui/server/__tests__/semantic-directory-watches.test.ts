import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { SemanticDirectoryWatches } from "../semantic-directory-watches";

it("tracks new and replaced directories, ignores superseded scans and releases all watches", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lucy-watch-"));
  const dir = path.join(root, "warehouse");
  const nested = path.join(dir, "_schema");
  const changed = vi.fn();
  const watches = new SemanticDirectoryWatches(changed, vi.fn());
  const scan = async (...dirs: string[]) => {
    const pass = watches.beginScan();
    for (const name of dirs) await pass.visit(name);
    pass.complete();
  };
  const expectChange = async (file: string) => {
    changed.mockClear();
    await writeFile(file, "tables: {}");
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
  };
  try {
    await mkdir(dir);
    await scan(dir);
    const stale = watches.beginScan();
    await mkdir(nested);
    await scan(dir, nested);
    stale.complete();
    await expectChange(path.join(nested, "one.yaml"));
    await rename(dir, path.join(root, "old"));
    await mkdir(nested, { recursive: true });
    await scan(dir, nested);
    await expectChange(path.join(nested, "two.yaml"));
    await scan(dir);
    changed.mockClear();
    await writeFile(path.join(nested, "pruned.yaml"), "tables: {}");
    const last = watches.beginScan();
    const pending = last.visit(nested);
    watches.close();
    await pending;
    last.complete();
    await writeFile(path.join(dir, "stopped.yaml"), "tables: {}");
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(changed).not.toHaveBeenCalled();
  } finally {
    watches.close();
    await rm(root, { recursive: true, force: true });
  }
});
