import { watch, type FSWatcher } from "node:fs";
import { stat } from "node:fs/promises";

/**
 * Linux Node 22 implements recursive watch in JS. A burst of file creates
 * repeatedly calls readdirSync on the same directory, starving the WebUI.
 * Attach one non-recursive watch per directory during existing async discovery.
 * Notifications are hints only. Metadata and digest passes remain authoritative.
 */
export class SemanticDirectoryWatches {
  private readonly active = new Map<string, { inode: string; watcher: FSWatcher }>();
  private epoch = 0;
  private closed = false;

  constructor(private readonly changed: () => void, private readonly lost: () => void) {}

  beginScan() {
    const epoch = ++this.epoch;
    const current = () => !this.closed && epoch === this.epoch;
    const seen = new Set<string>();
    return {
      visit: async (dir: string) => {
        if (!current()) return;
        seen.add(dir);
        try {
          const info = await stat(dir, { bigint: true });
          if (!current()) return;
          const inode = info.dev + ":" + info.ino;
          const old = this.active.get(dir);
          if (old?.inode === inode) return;
          // Atomic replacement at the same path leaves inotify on the old inode.
          const watcher = watch(dir, { persistent: false, recursive: false }, this.changed);
          watcher.on("error", () => {
            if (this.active.get(dir)?.watcher !== watcher) return;
            this.active.delete(dir);
            watcher.close();
            this.lost();
          });
          this.active.set(dir, { inode, watcher });
          old?.watcher.close();
        } catch (err) {
          if (!current()) return;
          if ((err as NodeJS.ErrnoException).code === "ENOENT") {
            seen.delete(dir);
          } else {
            this.lost();
          }
        }
      },
      // Never prune on an incomplete, superseded or stopped enumeration.
      complete: () => {
        if (!current()) return;
        for (const [dir, { watcher }] of this.active) {
          if (seen.has(dir)) continue;
          this.active.delete(dir);
          watcher.close();
        }
      }
    };
  }

  close() {
    this.closed = true;
    for (const { watcher } of this.active.values()) watcher.close();
    this.active.clear();
  }
}
