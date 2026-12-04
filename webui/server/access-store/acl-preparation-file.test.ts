import { chmod, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readAclPreparationFile, writeAclPreparationFile } from "./acl-preparation-file.js";

describe("prepared access snapshot carrier", () => {
  let root: string;
  const version = "123-fixture";
  const payload = Buffer.from([0, 8, 0xf1, 0xff]);
  const file = () => path.join(root, ".ktx-ui", "acl-preparation.v1.json");

  beforeEach(async () => { root = await mkdtemp(path.join(os.tmpdir(), "lucy-prepared-access-")); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it("round-trips binary policy bytes only for the independently confirmed access version", async () => {
    await expect(readAclPreparationFile(root, version)).resolves.toBeNull();
    await writeAclPreparationFile(root, version, payload);
    await expect(readAclPreparationFile(root, version)).resolves.toEqual(payload);
    await expect(readAclPreparationFile(root, "124-other")).resolves.toBeNull();
    expect((await stat(file())).mode & 0o777).toBe(0o600);
  });

  it("refuses changed bytes, wide file permission and symlink without mutating the carrier", async () => {
    await writeAclPreparationFile(root, version, payload);
    const mutated = JSON.parse(await readFile(file(), "utf8"));
    mutated.payload = Buffer.from("wrong").toString("base64");
    await writeFile(file(), JSON.stringify(mutated));
    await expect(readAclPreparationFile(root, version)).resolves.toBeNull();
    expect(JSON.parse(await readFile(file(), "utf8"))).toEqual(mutated);

    await writeAclPreparationFile(root, version, payload);
    await chmod(file(), 0o644);
    await expect(readAclPreparationFile(root, version)).resolves.toBeNull();
    expect((await stat(file())).mode & 0o777).toBe(0o644);

    const original = path.join(root, "linked-preparation.json");
    await writeFile(original, await readFile(file()), { mode: 0o600 });
    await rm(file());
    await symlink(original, file());
    await expect(readAclPreparationFile(root, version)).resolves.toBeNull();
  });
});
