import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const instancePath = (root: string) => path.resolve(root, ".ktx-ui/semantic-instance-id");

export async function readSemanticInstanceId(root: string): Promise<string> {
  const id = (await readFile(instancePath(root), "utf8")).trim();
  if (!id) throw new Error("empty semantic instance id");
  return id;
}

/** Publish a complete id without replacing a concurrent writer's identity.
 * Only a missing file allows initialization. A broken volume must not rotate the id. */
export async function resolveSemanticInstanceId(root: string): Promise<string> {
  try {
    return await readSemanticInstanceId(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const file = instancePath(root);
  const id = `inst_${randomUUID()}`;
  const tmp = `${file}.${id}`;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(tmp, `${id}\n`, { flag: "wx" });
  try {
    await link(tmp, file);
    return id;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return await readSemanticInstanceId(root);
  } finally {
    await rm(tmp, { force: true });
  }
}
