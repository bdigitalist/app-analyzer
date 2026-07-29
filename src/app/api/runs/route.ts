import { executeAuditRun } from "@/lib/analyzer/run";
import {
  createRunId,
  listRunSummaries,
  maskEmail,
  projectRelativePath,
  projectSlugFromBaseUrl,
  writeRunRecord,
} from "@/lib/analyzer/store";
import type { AuditRunConfig, RunMode, RunRecord, ViewportMode } from "@/lib/analyzer/types";
import { executeVideoRun } from "@/lib/analyzer/video-run";
import {
  enforceRateLimit,
  noStoreJson,
  normalizeSecureBaseUrl,
  rejectCrossOriginRequest,
  validateCredentials,
} from "@/lib/analyzer/request-security";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET() {
  if (process.env.APP_MODE === "public") {
    return noStoreJson({ runs: [] });
  }

  const runs = await listRunSummaries(30);
  return noStoreJson({
    runs: runs.map((r) => ({
      runId: r.runId,
      status: r.status,
      mode: r.mode ?? "audit",
      projectSlug: r.projectSlug ?? null,
      storagePath: projectRelativePath(r.runId),
      createdAt: r.createdAt,
      config: r.config,
      progress: r.progress,
      summary: r.report?.summary ?? null,
      videoReport: r.videoReport
        ? {
            viewportMode: r.videoReport.viewportMode,
            routeCount: r.videoReport.routeCount,
            videoRel: r.videoReport.videoRel,
            durationMs: r.videoReport.durationMs,
          }
        : null,
      error: r.error ?? null,
    })),
  });
}

export async function POST(req: Request) {
  const originError = rejectCrossOriginRequest(req);
  if (originError) return originError;

  const rateLimitError = enforceRateLimit(req, "runs", 10);
  if (rateLimitError) return rateLimitError;

  const body = (await req.json()) as Partial<AuditRunConfig> & {
    mode?: RunMode;
  };
  let baseUrl: string;
  const email = (body.email ?? "").trim();
  const password = body.password ?? "";
  const authMode = body.authMode === "public" ? "public" : "app";
  const mode: RunMode = body.mode === "video" ? "video" : "audit";
  const viewportMode: ViewportMode =
    body.viewportMode === "mobile" ? "mobile" : "desktop";
  const fillForms = body.fillForms === true;

  const routes = Array.isArray(body.routes)
    ? body.routes
        .filter((r) => r && typeof r.path === "string" && r.path.trim())
        .map((r) => ({
          id: String(r.id || r.path),
          path: String(r.path).trim(),
          label: String(r.label || r.path).trim(),
          group: r.group ? String(r.group) : undefined,
        }))
    : [];

  const credentialError = validateCredentials(email, password, authMode);
  if (!(body.baseUrl ?? "").trim() || credentialError) {
    return noStoreJson(
      { error: credentialError ?? "Base URL gerekli." },
      { status: 400 },
    );
  }

  if (routes.length === 0) {
    return noStoreJson(
      { error: "En az bir rota gerekli. Keşfet veya path ekleyin." },
      { status: 400 },
    );
  }

  try {
    baseUrl = normalizeSecureBaseUrl(body.baseUrl ?? "");
  } catch (error) {
    return noStoreJson(
      { error: error instanceof Error ? error.message : "Geçersiz Base URL." },
      { status: 400 },
    );
  }

  const projectSlug = projectSlugFromBaseUrl(baseUrl);
  const runId = createRunId(baseUrl);
  const now = new Date().toISOString();
  const config: AuditRunConfig = {
    baseUrl,
    email,
    password,
    authMode,
    headless: body.headless !== false,
    limit: typeof body.limit === "number" ? body.limit : 0,
    routes,
    routeIds: routes.map((r) => r.id),
    mode,
    viewportMode,
    fillForms,
  };

  const record: RunRecord = {
    runId,
    status: "queued",
    createdAt: now,
    updatedAt: now,
    mode,
    projectSlug,
    config: {
      baseUrl,
      emailMasked: maskEmail(email),
      headless: config.headless !== false,
      limit: config.limit ?? 0,
      routeIds: routes.map((r) => r.id),
      routeCount: routes.length,
      viewportMode,
      fillForms,
      authMode,
    },
    progress: { current: 0, total: 0, currentLabel: "Sırada" },
    log: [
      {
        at: now,
        level: "sys",
        message:
          mode === "video"
            ? `Video kuyruğa alındı · ${projectRelativePath(runId)}`
            : `Test kuyruğa alındı · ${projectRelativePath(runId)}`,
      },
    ],
  };

  await writeRunRecord(record);

  if (mode === "video") {
    void executeVideoRun(runId, config, record);
  } else {
    void executeAuditRun(runId, config, record);
  }

  return noStoreJson(
    { runId, mode, projectSlug, storagePath: projectRelativePath(runId) },
    { status: 201 },
  );
}
