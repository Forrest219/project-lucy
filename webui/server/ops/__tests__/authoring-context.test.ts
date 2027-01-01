import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { resolveSemanticInstanceId } from "../../semantic-instance.js";
import { authoringContext } from "../authoring-context.js";

describe("persistent author identity", () => {
  it("reads only, publishes one complete identity, and never repairs an unreadable identity", async () => {
    const projectRoot = await mkdtemp(path.join(tmpdir(), "author-id-"));
    const file = path.join(projectRoot, ".ktx-ui/semantic-instance-id");
    const authority = { authoringGeneration: () => "v1+digest" };
    try {
      expect(await authoringContext({projectRoot, authority})).toEqual({ auditUnavailable: true });
      await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" });
      const ids = await Promise.all(Array.from({length: 12}, () => resolveSemanticInstanceId(projectRoot)));
      expect(new Set(ids).size).toBe(1);
      expect(await authoringContext({projectRoot, authority})).toEqual({ instance: ids[0], policyGeneration: "v1+digest" });
      authority.authoringGeneration = () => "v2+";
      expect(await authoringContext({projectRoot, authority})).toEqual({ auditUnavailable: true });
      await writeFile(file, "");
      await expect(resolveSemanticInstanceId(projectRoot)).rejects.toThrow();
      expect(await readFile(file, "utf8")).toBe("");
    } finally {
      await rm(projectRoot, {recursive:true,force:true});
    }
  });
});
