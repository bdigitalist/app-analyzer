import { promises as fs } from "node:fs";
import path from "node:path";
import { runDir } from "./store";

/** Bellekteki aktif koşu iptal sinyalleri (aynı Node sürecinde) */
const controllers = new Map<string, AbortController>();

export class RunCancelledError extends Error {
  constructor(message = "Koşu kullanıcı tarafından durduruldu") {
    super(message);
    this.name = "RunCancelledError";
  }
}

function cancelFlagPath(runId: string): string {
  return path.join(runDir(runId), "cancel.flag");
}

export function beginRunControl(runId: string): AbortSignal {
  const existing = controllers.get(runId);
  if (existing && !existing.signal.aborted) {
    existing.abort();
  }
  const ac = new AbortController();
  controllers.set(runId, ac);
  void fs.unlink(cancelFlagPath(runId)).catch(() => undefined);
  return ac.signal;
}

export function endRunControl(runId: string): void {
  controllers.delete(runId);
  void fs.unlink(cancelFlagPath(runId)).catch(() => undefined);
}

/** Bu Node sürecinde koşu hâlâ aktif mi? */
export function isRunActive(runId: string): boolean {
  const ac = controllers.get(runId);
  return Boolean(ac && !ac.signal.aborted);
}

/**
 * UI / API: koşuyu yarıda bırak.
 * @returns `"aborted"` canlı süreç sinyali aldı; `"flagged"` orphan (süreç yok).
 */
export async function requestCancel(
  runId: string,
): Promise<"aborted" | "flagged"> {
  await fs.mkdir(runDir(runId), { recursive: true });
  await fs.writeFile(cancelFlagPath(runId), new Date().toISOString(), "utf8");
  const ac = controllers.get(runId);
  if (ac && !ac.signal.aborted) {
    ac.abort();
    return "aborted";
  }
  return "flagged";
}

export async function isCancelRequested(
  runId: string,
  signal?: AbortSignal,
): Promise<boolean> {
  if (signal?.aborted) return true;
  try {
    await fs.access(cancelFlagPath(runId));
    return true;
  } catch {
    return false;
  }
}

export async function throwIfCancelled(
  runId: string,
  signal?: AbortSignal,
): Promise<void> {
  if (await isCancelRequested(runId, signal)) {
    throw new RunCancelledError();
  }
}
