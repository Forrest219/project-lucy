type Projection = { name: string; yaml: string }[];

// Keep the same enumerated view as verifySources. In particular, do not read
// from the live project, even if KTX asks for a file absent from this snapshot.
export async function projectProofFiles(files: Map<string, Buffer>, connectionId: string): Promise<Projection> {
  const project = {
    fileStore: {
      async listFiles(dir: string) {
        return { files: [...files.keys()].filter((key) => key.startsWith(dir + "/")) };
      },
      async readFile(key: string) {
        const bytes = files.get(key);
        if (!bytes) throw new Error("semantic_proof_file_missing");
        return { content: bytes.toString() };
      }
    }
  };
  const modulePath = "/usr/local/lib/node_modules/@kaelio/ktx/dist/context/sl/local-sl.js";
  const { loadLocalSlSourceRecords } = await import(modulePath);
  const records: Projection = await loadLocalSlSourceRecords(project, { connectionId });
  // Only the two fields consumed by proof verification cross the thread boundary.
  return records.map(({ name, yaml }) => ({ name, yaml }));
}
