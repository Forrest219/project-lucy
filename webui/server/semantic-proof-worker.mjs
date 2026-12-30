import { parentPort } from "node:worker_threads";
import { register } from "tsx/esm/api";

register();
const { buildSourceGraph } = await import("./semantic-source-graph.ts");
const { projectProofFiles } = await import("./semantic-proof-projection.ts");

parentPort.on("message", async ({ id, files, connectionId }) => {
  try {
    // Structured clone preserves the view, but not the Buffer prototype.
    for (const [key, bytes] of files) {
      files.set(key, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    }
    if (connectionId === undefined) {
      const { sources, invalid } = buildSourceGraph(files);
      parentPort.postMessage({ id, result: { sources, invalid } });
    } else {
      const result = await projectProofFiles(files, connectionId);
      parentPort.postMessage({ id, result });
    }
  } catch {
    // Parser errors can include source text. Do not forward it to the caller.
    parentPort.postMessage({ id, error: "semantic_proof_worker_failed" });
  }
});
