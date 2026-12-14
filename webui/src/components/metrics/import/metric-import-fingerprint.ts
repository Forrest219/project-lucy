/** Deterministic content identity for preview freshness, not a security credential.
 * Does not depend on Secure Context APIs: Lucy can be used over private-network HTTP.
 * The server separately signs/revalidates the rows and candidate set before writing.
 */
export function importContentFingerprint(bytes: Uint8Array): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < bytes.length; index += 1) {
    first = Math.imul(first ^ bytes[index], 0x01000193);
    second = Math.imul(second ^ bytes[index], 0x85ebca6b);
  }
  return `${(first >>> 0).toString(16).padStart(8, "0")}${(second >>> 0).toString(16).padStart(8, "0")}:${bytes.length}`;
}
