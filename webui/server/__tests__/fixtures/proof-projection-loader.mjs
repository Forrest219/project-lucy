// Redirect only the pinned KTX import in the test worker. The production worker,
// project adapter, thread boundary and snapshot data are all real.
import { register } from "node:module";
import { isMainThread } from "node:worker_threads";

const ktx = "/usr/local/lib/node_modules/@kaelio/ktx/dist/context/sl/local-sl.js";
if (!new URL(import.meta.url).search) register(import.meta.url + "?loader");

export async function resolve(specifier, context, next) {
  if (specifier === ktx || specifier === "file://" + ktx) {
    return { url: import.meta.url, shortCircuit: true };
  }
  return next(specifier, context);
}

export async function loadLocalSlSourceRecords({ fileStore }, { connectionId }) {
  if (isMainThread) throw new Error("unexpected synchronous projection");
  if (connectionId === "stall") return new Promise(() => {});
  if (connectionId === "crash") process.exit(11);
  if (connectionId === "missing") await fileStore.readFile("not-in-snapshot");
  const { files } = await fileStore.listFiles("semantic-layer/" + connectionId);
  return Promise.all(files.map(async (key) => ({
    name: key.split("/").at(-1),
    yaml: (await fileStore.readFile(key)).content,
    extra: () => {} // Raw KTX records must not be posted back to the parent.
  })));
}
