import { withConnectionCapabilityFence } from "./admin/connection-capability-fence.js";
import { sharedConnectionCapabilitySnapshotRegistry } from "./admin/connection-capability-snapshot.js";

// Lock order: ktx queue -> connection fence -> display -> publish.
// Every formal connection/config writer invalidates prior capability proofs
// before mutation, including failed writes and rollback paths.
let ktxYamlWriteTail: Promise<unknown> = Promise.resolve();

export function withKtxYamlWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const enter = () => withConnectionCapabilityFence(async () => {
    sharedConnectionCapabilitySnapshotRegistry.invalidate("*");
    return fn();
  });
  const run = ktxYamlWriteTail.then(enter, enter);
  ktxYamlWriteTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}
