import { promises as fs } from "node:fs";
import path from "node:path";

const PROJECTS_ROOT = path.join(process.cwd(), "data", "projects");
const MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 hours

function isPublicMode(): boolean {
  return process.env.APP_MODE === "public";
}

export async function scheduleRunCleanup(runId: string): Promise<void> {
  if (!isPublicMode()) return;

  const sep = "__";
  const idx = runId.lastIndexOf(sep);
  if (idx <= 0) return;

  const projectSlug = runId.slice(0, idx);
  const stamp = runId.slice(idx + sep.length);
  const runDir = path.join(PROJECTS_ROOT, projectSlug, stamp);

  setTimeout(async () => {
    try {
      await fs.rm(runDir, { recursive: true, force: true });
    } catch {
      // directory may already be gone
    }
  }, MAX_AGE_MS);
}

export async function cleanupOldRuns(): Promise<number> {
  if (!isPublicMode()) return 0;

  let removed = 0;
  const cutoff = Date.now() - MAX_AGE_MS;

  try {
    const projects = await fs.readdir(PROJECTS_ROOT, { withFileTypes: true });
    for (const proj of projects) {
      if (!proj.isDirectory()) continue;
      const projDir = path.join(PROJECTS_ROOT, proj.name);
      const stamps = await fs.readdir(projDir, { withFileTypes: true });
      for (const stamp of stamps) {
        if (!stamp.isDirectory()) continue;
        const stampDir = path.join(projDir, stamp.name);
        try {
          const stat = await fs.stat(stampDir);
          if (stat.mtimeMs < cutoff) {
            await fs.rm(stampDir, { recursive: true, force: true });
            removed++;
          }
        } catch {
          // skip
        }
      }
      // remove empty project dirs
      try {
        const remaining = await fs.readdir(projDir);
        if (remaining.length === 0) {
          await fs.rmdir(projDir);
        }
      } catch {
        // skip
      }
    }
  } catch {
    // data/projects may not exist yet
  }

  return removed;
}
