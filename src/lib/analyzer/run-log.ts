import type { RunLogLevel, RunLogLine, RunRecord } from "./types";
import { writeRunRecord } from "./store";

const MAX_LOG = 500;

export function makeLogLine(
  level: RunLogLevel,
  message: string,
): RunLogLine {
  return {
    at: new Date().toISOString(),
    level,
    message,
  };
}

export async function patchRunWithLog(
  base: RunRecord,
  patch: Partial<RunRecord>,
  lines?: Array<{ level: RunLogLevel; message: string }>,
): Promise<RunRecord> {
  const extra = (lines ?? []).map((l) => makeLogLine(l.level, l.message));
  const log = [...(patch.log ?? base.log ?? []), ...extra].slice(-MAX_LOG);
  const next: RunRecord = {
    ...base,
    ...patch,
    log,
    updatedAt: new Date().toISOString(),
  };
  await writeRunRecord(next);
  return next;
}
