import { watch, type FSWatcher } from "node:fs";
import path from "node:path";

// A second inventory cannot see create/unlink or rename/restore between scans.
// Watch directory entries as well as in-place changes. Only authority names are
// interesting in shared parents (e.g. the coordinator itself updates .ktx-ui).
// This detects out-of-band drift, not a substitute for exclusive volume ownership.
export class FileGeneration {
  private readonly observed = new Map<string, { names: Set<string>; all: boolean; handle: FSWatcher }>();
  private dirty = false;

  track(file: string, directory = false): void {
    const dir = directory ? file : path.dirname(file);
    const name = path.basename(file);
    const current = this.observed.get(dir);
    if (current) {
      if (directory) current.all = true;
      else current.names.add(name);
      return;
    }
    try {
      const handle = watch(dir, { persistent: false }, (_event, entry) => {
        const scope = this.observed.get(dir);
        if (!entry || scope?.all || scope?.names.has(entry)) this.dirty = true;
      });
      handle.once("error", () => { this.dirty = true; });
      handle.once("close", () => { this.dirty = true; });
      this.observed.set(dir, { names: new Set(directory ? [] : [name]), all: directory, handle });
    } catch (error) {
      // An optional subtree may not exist yet. Its creation must still be
      // observed at the nearest existing parent. All other errors reject capture.
      if (!directory && (error as NodeJS.ErrnoException).code === "ENOENT" && file !== dir) {
        this.track(dir);
        return;
      }
      throw error;
    }
  }

  async stable() {
    // Drain queued filesystem notifications before the final lease check.
    await new Promise<void>(resolve => setImmediate(resolve));
    return !this.dirty;
  }

  close() {
    for (const { handle } of this.observed.values()) handle.close();
    this.observed.clear();
  }
}
