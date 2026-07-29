import { promises as fs } from "node:fs";
import path from "node:path";
import type { AuditReport, RunRecord } from "./types";

/** data/projects/{proje}/{tarih-saat}/ */
const PROJECTS_ROOT = path.join(process.cwd(), "data", "projects");
/** Eski düz yapı (geriye uyumluluk) */
const LEGACY_RUNS_ROOT = path.join(process.cwd(), "data", "runs");

export function projectSlugFromBaseUrl(baseUrl: string): string {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase().replace(/^www\./, "");
    const slug = host
      .replace(/[^a-z0-9.-]+/gi, "-")
      .replace(/\.+/g, ".")
      .replace(/^-+|-+$/g, "")
      .replace(/^\.+|\.+$/g, "");
    return slug || "unknown-host";
  } catch {
    return "unknown-host";
  }
}

export function parseRunId(runId: string): {
  projectSlug: string;
  stamp: string;
  legacy: boolean;
} {
  const sep = "__";
  const idx = runId.lastIndexOf(sep);
  if (idx <= 0) {
    return { projectSlug: "_legacy", stamp: runId, legacy: true };
  }
  return {
    projectSlug: runId.slice(0, idx),
    stamp: runId.slice(idx + sep.length),
    legacy: false,
  };
}

export function isValidRunId(runId: string): boolean {
  if (!runId || runId.length > 200) return false;
  if (runId.includes("..") || runId.includes("/") || runId.includes("\\")) {
    return false;
  }
  return /^[a-zA-Z0-9._-]+$/.test(runId);
}

export function runDir(runId: string): string {
  const { projectSlug, stamp, legacy } = parseRunId(runId);
  if (legacy) {
    return path.join(LEGACY_RUNS_ROOT, stamp);
  }
  return path.join(PROJECTS_ROOT, projectSlug, stamp);
}

export function screenshotsDir(runId: string): string {
  return path.join(runDir(runId), "screenshots");
}

export function recordPath(runId: string): string {
  return path.join(runDir(runId), "run.json");
}

export function projectRelativePath(runId: string): string {
  const { projectSlug, stamp, legacy } = parseRunId(runId);
  if (legacy) return `runs/${stamp}`;
  return `projects/${projectSlug}/${stamp}`;
}

export async function ensureRunDirs(runId: string): Promise<void> {
  await fs.mkdir(screenshotsDir(runId), { recursive: true });
}

export async function writeRunRecord(record: RunRecord): Promise<void> {
  await ensureRunDirs(record.runId);
  await fs.writeFile(recordPath(record.runId), JSON.stringify(record, null, 2), "utf8");
}

export async function readRunRecord(runId: string): Promise<RunRecord | null> {
  if (!isValidRunId(runId)) return null;
  try {
    const raw = await fs.readFile(recordPath(runId), "utf8");
    return JSON.parse(raw) as RunRecord;
  } catch {
    // Eski düz dizinlerde kalan kayıtlar
    try {
      const legacyPath = path.join(LEGACY_RUNS_ROOT, runId, "run.json");
      const raw = await fs.readFile(legacyPath, "utf8");
      return JSON.parse(raw) as RunRecord;
    } catch {
      return null;
    }
  }
}

async function collectRunIdsUnderProjects(): Promise<string[]> {
  const ids: string[] = [];
  try {
    const projects = await fs.readdir(PROJECTS_ROOT, { withFileTypes: true });
    for (const project of projects) {
      if (!project.isDirectory()) continue;
      if (project.name.startsWith(".")) continue;
      const projectPath = path.join(PROJECTS_ROOT, project.name);
      const stamps = await fs.readdir(projectPath, { withFileTypes: true });
      for (const stamp of stamps) {
        if (!stamp.isDirectory()) continue;
        ids.push(`${project.name}__${stamp.name}`);
      }
    }
  } catch {
    /* projects yok */
  }
  return ids;
}

async function collectLegacyRunIds(): Promise<string[]> {
  try {
    const entries = await fs.readdir(LEGACY_RUNS_ROOT, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
}

export async function listRunSummaries(limit = 20): Promise<RunRecord[]> {
  const ids = [...(await collectRunIdsUnderProjects()), ...(await collectLegacyRunIds())];
  const records: RunRecord[] = [];
  for (const id of ids) {
    const rec = await readRunRecord(id);
    if (rec) records.push(rec);
  }
  return records
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}

export async function writeReport(runId: string, report: AuditReport): Promise<void> {
  await fs.writeFile(
    path.join(runDir(runId), "report.json"),
    JSON.stringify(report, null, 2),
    "utf8",
  );
}

export function maskEmail(email: string): string {
  const trimmed = email.trim();
  if (!trimmed) return "herkese açık";
  const [user, domain] = trimmed.split("@");
  if (!domain) return "***";
  const u = user.length <= 2 ? "*" : `${user[0]}***${user[user.length - 1]}`;
  return `${u}@${domain}`;
}

function formatStamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const ms = String(d.getMilliseconds()).padStart(3, "0");
  return (
    `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-` +
    `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${ms}`
  );
}

/**
 * runId = {proje}__{YYYYMMDD-HHMMSS-mmm}
 * Disk: data/projects/{proje}/{YYYYMMDD-HHMMSS-mmm}/
 */
export function createRunId(baseUrl: string): string {
  const projectSlug = projectSlugFromBaseUrl(baseUrl);
  const stamp = formatStamp(new Date());
  return `${projectSlug}__${stamp}`;
}
