/**
 * In-process marker for admin policy writes. A wide Role/Agent write holds the
 * control plane's own RSS at its highest (full-config parse and compile); the
 * periodic helper children (ktx status, diagnostic collector) are deferred
 * while it runs so their 70-125 MiB is not added on top of that peak.
 */
let active = 0;

export function heavyWriteActive(): boolean {
  return active > 0;
}

/** Marks one heavy write as running. The returned end function is idempotent. */
export function beginHeavyWrite(): () => void {
  active += 1;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    active -= 1;
  };
}
