import {
  chromium,
  type Browser,
  type Page,
  type Request,
  type Response,
} from "playwright";
import {
  collectDomFindings,
  findingsFromConsole,
  findingsFromNetwork,
  findingsFromPageErrors,
  isNoisyConsole,
  isNoisyNetwork,
  isNoisyPageError,
  worstSeverity,
} from "./checks";
import { resolveRoutesFromConfig } from "./catalog";
import { loginWithEmailPassword } from "./login";
import { dismissFirstVisitOverlays } from "./first-visit";
import {
  runLivePath,
  shouldCaptureLive,
  startLiveStream,
  type LiveStreamHandle,
} from "./live-preview";
import {
  registerLivePage,
  unregisterLivePage,
} from "./live-viewport";
import { createExploreSession, explorePage, type ExploreSession } from "./explore";
import { capturePageScreenshots } from "./settle-screenshot";
import {
  buildAuditSummary,
  formatHealthSummaryLine,
  pageBadgeLabel,
  sortPagesByPriority,
} from "./health-score";
import { AUDIT_METHODOLOGY } from "./methodology";
import { runStandardChecks, type StandardsProgress } from "./standards";
import { patchRunWithLog } from "./run-log";
import {
  beginRunControl,
  endRunControl,
  RunCancelledError,
  throwIfCancelled,
} from "./run-control";
import { redactSecrets } from "./request-security";
import { scheduleRunCleanup } from "./cleanup";
import type { AuditRoute } from "./routes";
import {
  maskEmail,
  screenshotsDir,
  writeReport,
} from "./store";
import type {
  AuditReport,
  AuditRunConfig,
  Finding,
  NetworkFailure,
  PageAuditResult,
  RunLogLevel,
  RunRecord,
  StandardCheckResult,
  ViewportMode,
} from "./types";

const DESKTOP_VIEWPORT = { width: 1440, height: 900 } as const;
const MOBILE_VIEWPORT = { width: 390, height: 844 } as const;
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

function viewportFor(mode: ViewportMode = "desktop") {
  return mode === "mobile" ? MOBILE_VIEWPORT : DESKTOP_VIEWPORT;
}

function sameOrigin(baseUrl: string, url: string): boolean {
  try {
    return new URL(url).origin === new URL(baseUrl).origin;
  } catch {
    return false;
  }
}

const BROWSER_ARGS = ["--disable-dev-shm-usage", "--no-sandbox", "--disable-setuid-sandbox"];

async function launchBrowser(headless: boolean): Promise<Browser> {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined;
  try {
    return await chromium.launch({
      headless,
      executablePath,
      args: BROWSER_ARGS,
    });
  } catch (launchErr) {
    const msg = launchErr instanceof Error ? launchErr.message : String(launchErr);
    if (!msg.includes("Executable doesn't exist")) throw launchErr;
    try {
      return await chromium.launch({
        channel: "chrome",
        headless,
        args: BROWSER_ARGS,
      });
    } catch {
      return await chromium.launch({
        channel: "msedge",
        headless,
        args: BROWSER_ARGS,
      });
    }
  }
}

type PageCollectors = {
  consoleErrors: string[];
  pageErrors: string[];
  networkFailures: NetworkFailure[];
  attach: (page: Page) => void;
  reset: () => void;
};

function createCollectors(baseUrl: string): PageCollectors {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const networkFailures: NetworkFailure[] = [];
  const seenNet = new Set<string>();

  return {
    consoleErrors,
    pageErrors,
    networkFailures,
    attach(page: Page) {
      page.on("console", (msg) => {
        if (msg.type() !== "error") return;
        const text = msg.text();
        if (isNoisyConsole(text)) return;
        consoleErrors.push(text);
      });
      page.on("pageerror", (err) => {
        if (isNoisyPageError(err.message)) return;
        pageErrors.push(err.message);
      });
      page.on("requestfailed", (req: Request) => {
        const url = req.url();
        if (!sameOrigin(baseUrl, url)) return;
        if (url.includes("/_next/static")) return;
        const errorText = req.failure()?.errorText;
        if (isNoisyNetwork(url, errorText)) return;
        const key = `fail:${req.method()}:${url}`;
        if (seenNet.has(key)) return;
        seenNet.add(key);
        networkFailures.push({ url, method: req.method(), errorText });
      });
      page.on("response", (res: Response) => {
        const status = res.status();
        if (status < 400) return;
        const url = res.url();
        if (!sameOrigin(baseUrl, url)) return;
        if (res.request().resourceType() === "document") return;
        if (url.includes("/_next/static") || url.includes("favicon")) return;
        if (isNoisyNetwork(url)) return;
        const key = `res:${status}:${url}`;
        if (seenNet.has(key)) return;
        seenNet.add(key);
        networkFailures.push({
          url,
          method: res.request().method(),
          status,
        });
      });
    },
    reset() {
      consoleErrors.length = 0;
      pageErrors.length = 0;
      networkFailures.length = 0;
      seenNet.clear();
    },
  };
}

/**
 * Tek seferlik zaman aşımı ürün hatası sayılmasın: bir kez yeniden dene.
 * (Koşular arası kritik sayısı oynamasının ana kaynağı goto timeout'larıydı.)
 */
async function gotoWithRetry(
  page: Page,
  url: string,
): Promise<{ response: Awaited<ReturnType<Page["goto"]>>; retried: boolean }> {
  try {
    const response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    return { response, retried: false };
  } catch (err) {
    if (!/timeout/i.test(err instanceof Error ? err.message : String(err))) {
      throw err;
    }
    await page.waitForTimeout(2_000);
    const response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    return { response, retried: true };
  }
}

async function auditRoute(
  page: Page,
  baseUrl: string,
  route: AuditRoute,
  collectors: PageCollectors,
  shotDir: string,
  exploreSession: ExploreSession,
  fillForms: boolean,
  onStandardsProgress?: StandardsProgress,
  relogin?: () => Promise<void>,
  authRequired = true,
): Promise<PageAuditResult> {
  collectors.reset();
  const started = Date.now();
  let httpStatus: number | null = null;
  const findings: Finding[] = [];
  let checks: StandardCheckResult[] = [];

  try {
    const nav = await gotoWithRetry(page, `${baseUrl}${route.path}`);
    let response = nav.response;
    if (nav.retried) {
      findings.push({
        severity: "warn",
        code: "slow_navigation",
        message:
          "İlk yükleme 60 sn zaman aşımına uğradı; ikinci denemede açıldı (yavaş yanıt)",
      });
    }
    httpStatus = response?.status() ?? null;
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
    await page.waitForTimeout(500);

    // Oturum düştüyse login'e yönlenir — bir kez yeniden giriş yapıp dene.
    // (auth_redirect kritiği çoğu zaman ürün hatası değil, uzun koşuda süre dolması.)
    if (
      relogin &&
      new URL(page.url()).pathname.toLowerCase().includes("/login")
    ) {
      await relogin();
      response = await page.goto(`${baseUrl}${route.path}`, {
        waitUntil: "domcontentloaded",
        timeout: 60_000,
      });
      httpStatus = response?.status() ?? httpStatus;
      await page
        .waitForLoadState("networkidle", { timeout: 20_000 })
        .catch(() => undefined);
      await page.waitForTimeout(500);
      findings.push({
        severity: "warn",
        code: "session_renewed",
        message:
          "Oturum süresi dolmuştu; yeniden giriş yapılıp sayfa tekrar denendi",
      });
    }

    if (httpStatus !== null && httpStatus >= 400) {
      findings.push({
        severity: httpStatus >= 500 ? "fail" : "warn",
        code: "http_status",
        message: `HTTP ${httpStatus}`,
      });
    }

    // Kaydır + güvenli etkileşimler (chrome menü koşu başına 1 kez)
    findings.push(
      ...(await explorePage(page, exploreSession, { fillForms })),
    );

    // WCAG / OWASP / Web Vitals / HTML / ISO 25010 standartları
    const std = await runStandardChecks(page, response, onStandardsProgress);
    checks = std.checks;
    findings.push(...std.findings);

    findings.push(...(await collectDomFindings(page, route.expectSelector, { authRequired })));
    findings.push(...findingsFromPageErrors([...collectors.pageErrors]));
    findings.push(...findingsFromConsole([...collectors.consoleErrors]));
    findings.push(...findingsFromNetwork([...collectors.networkFailures]));
  } catch (err) {
    findings.push({
      severity: "fail",
      code: "navigation",
      message: err instanceof Error ? err.message : String(err),
    });
  }

  let screenshotRel: string | null = null;
  let screenshotFoldRel: string | null = null;
  try {
    const shots = await capturePageScreenshots(page, shotDir, route.id);
    screenshotRel = shots.fullRel;
    screenshotFoldRel = shots.foldRel;
    if (!screenshotRel) {
      findings.push({
        severity: "warn",
        code: "screenshot",
        message: "Tam sayfa ekran görüntüsü alınamadı",
      });
    }
  } catch (err) {
    findings.push({
      severity: "warn",
      code: "screenshot",
      message: err instanceof Error ? err.message : String(err),
    });
  }

  // Özet severity: pass + araç notlarını ignore ederek gerçek ürün sorunlarına bak
  const issueFindings = findings.filter((f) => f.severity !== "pass");
  const issueChecks = checks
    .filter((c) => c.severity !== "pass")
    .map((c) => ({
      severity: c.severity,
      code: c.id,
      message: c.message,
      origin: c.origin,
    }));
  const severityPool =
    issueFindings.length || issueChecks.length
      ? [...issueFindings, ...issueChecks]
      : findings;

  return {
    id: route.id,
    label: route.label,
    group: route.group,
    path: route.path,
    finalUrl: page.url(),
    httpStatus,
    durationMs: Date.now() - started,
    severity: worstSeverity(severityPool),
    findings,
    checks,
    consoleErrors: [...collectors.consoleErrors],
    pageErrors: [...collectors.pageErrors],
    networkFailures: [...collectors.networkFailures],
    screenshotRel,
    screenshotFoldRel,
  };
}

async function patchRun(
  base: RunRecord,
  patch: Partial<RunRecord>,
  lines?: Array<{ level: RunLogLevel; message: string }>,
): Promise<RunRecord> {
  return patchRunWithLog(base, patch, lines);
}

export async function executeAuditRun(
  runId: string,
  config: AuditRunConfig,
  initial: RunRecord,
): Promise<void> {
  const live = shouldCaptureLive(config);
  let routes = resolveRoutesFromConfig(config.routes);
  if (routes.length === 0) {
    await patchRun(
      initial,
      { status: "failed", error: "Taranacak rota yok. Keşfet veya manuel path ekleyin." },
      [{ level: "fail", message: "Taranacak rota yok" }],
    );
    return;
  }
  if (config.limit && config.limit > 0) {
    routes = routes.slice(0, config.limit);
  }
  const vp = viewportFor(config.viewportMode ?? "desktop");
  const isPublic = config.authMode === "public";

  let record = await patchRun(
    initial,
    {
      status: "running",
      progress: {
        current: 0,
        total: routes.length,
        currentLabel: isPublic ? "Site açılıyor" : "Login",
        criticalFindings: 0,
        adviceFindings: 0,
      },
    },
    [
      { level: "sys", message: `Test oturumu başladı · ${routes.length} ekran` },
      { level: "info", message: `Hedef: ${config.baseUrl}` },
      {
        level: "info",
        message: isPublic
          ? "Mod: Açık site (giriş yok)"
          : "Mod: Uygulama (girişli)",
      },
      {
        level: "info",
        message: `Görünüm: ${config.viewportMode === "mobile" ? "Mobil (PWA)" : "Masaüstü"} · ${vp.width}×${vp.height}`,
      },
      {
        level: config.fillForms ? "warn" : "info",
        message: config.fillForms
          ? "Form doldurma AÇIK — örnek veri yazılacak (gönderilmez)"
          : "Form doldurma kapalı — yalnızca odak/etiket kontrolü",
      },
      {
        level: "sys",
        message:
          "Denetim çerçeveleri: WCAG 2.2 AA · OWASP ASVS/Headers · Web Vitals · HTML Living Standard · ISO/IEC 25010",
      },
      ...AUDIT_METHODOLOGY.map((m) => ({
        level: "info" as const,
        message: `  · ${m.framework} — ${m.meaning}`,
      })),
      {
        level: "info",
        message: isPublic ? "Site açılıyor…" : "Giriş yapılıyor…",
      },
    ],
  );

  const started = Date.now();
  let browser: Browser | undefined;
  let stream: LiveStreamHandle | null = null;
  const pages: PageAuditResult[] = [];
  const liveFile = runLivePath(runId);
  const signal = beginRunControl(runId);

  try {
    await throwIfCancelled(runId, signal);
    browser = await launchBrowser(true);
    signal.addEventListener(
      "abort",
      () => {
        void browser?.close().catch(() => undefined);
      },
      { once: true },
    );
    const context = await browser.newContext({
      viewport: vp,
      locale: "tr-TR",
      deviceScaleFactor: config.viewportMode === "mobile" ? 2 : 1,
      isMobile: config.viewportMode === "mobile",
      hasTouch: config.viewportMode === "mobile",
      userAgent: config.viewportMode === "mobile" ? IPHONE_UA : undefined,
    });
    const page = await context.newPage();
    registerLivePage(runId, page, config.viewportMode ?? "desktop");
    const collectors = createCollectors(config.baseUrl.replace(/\/$/, ""));
    collectors.attach(page);

    const baseUrl = config.baseUrl.replace(/\/$/, "");
    await throwIfCancelled(runId, signal);
    if (isPublic) {
      await page.goto(baseUrl, {
        waitUntil: "domcontentloaded",
        timeout: 60_000,
      });
    } else {
      await loginWithEmailPassword(page, baseUrl, config.email, config.password);
    }
    const dismissed = await dismissFirstVisitOverlays(page);
    stream = live
      ? startLiveStream(page, liveFile, 500, {
          controlId: runId,
          initialMode: config.viewportMode ?? "desktop",
        })
      : null;
    record = await patchRun(
      record,
      {
        progress: {
          current: 0,
          total: routes.length,
          currentLabel: isPublic ? "Site hazır" : "Login OK",
        },
      },
      [
        {
          level: "ok",
          message: isPublic ? "Site açıldı" : "Giriş başarılı",
        },
        {
          level: "info",
          message:
            dismissed > 0
              ? `İlk giriş uyarıları kapatıldı (${dismissed}) — sonraki sayfalarda tekrarlanmaz`
              : "İlk giriş uyarısı görülmedi",
        },
      ],
    );

    const shotDir = screenshotsDir(runId);
      const exploreSession = createExploreSession();
    let completedCritical = 0;
    let completedAdvice = 0;

    for (let i = 0; i < routes.length; i++) {
      await throwIfCancelled(runId, signal);
      const route = routes[i]!;
      let pagePhaseCritical = 0;
      let pagePhaseAdvice = 0;

      record = await patchRun(
        record,
        {
          progress: {
            current: i + 1,
            total: routes.length,
            currentLabel: route.label,
            criticalFindings: completedCritical,
            adviceFindings: completedAdvice,
          },
        },
        [
          {
            level: "info",
            message: `[${i + 1}/${routes.length}] ${route.label} · ${route.path}`,
          },
          {
            level: "info",
            message: "İçerik keşfi (kaydırma / form / sekme)…",
          },
        ],
      );

      const onStandardsProgress: StandardsProgress = async (event) => {
        await throwIfCancelled(runId, signal);
        const phase = event.message.match(
          /:\s*\d+\s*uygun\s*·\s*(\d+)\s*öneri\s*·\s*(\d+)\s*kritik/,
        );
        if (phase) {
          pagePhaseAdvice += Number(phase[1]);
          pagePhaseCritical += Number(phase[2]);
        }
        record = await patchRun(
          record,
          {
            progress: {
              current: i + 1,
              total: routes.length,
              currentLabel: route.label,
              criticalFindings: completedCritical + pagePhaseCritical,
              adviceFindings: completedAdvice + pagePhaseAdvice,
            },
          },
          [{ level: event.level, message: event.message }],
        );
      };

      const result = await auditRoute(
        page,
        baseUrl,
        route,
        collectors,
        shotDir,
        exploreSession,
        config.fillForms === true,
        onStandardsProgress,
        isPublic
          ? undefined
          : async () => {
              record = await patchRun(record, {}, [
                {
                  level: "warn",
                  message: "Oturum düşmüş — yeniden giriş yapılıyor…",
                },
              ]);
              await loginWithEmailPassword(
                page,
                baseUrl,
                config.email,
                config.password,
              );
            },
        !isPublic,
      );
      pages.push(result);
      const issues = result.findings.filter((f) => f.severity !== "pass");
      const passed = result.checks?.filter((c) => c.severity === "pass").length ?? 0;
      const checked = result.checks?.length ?? 0;
      const warnC = result.checks?.filter((c) => c.severity === "warn").length ?? 0;
      const failC = result.checks?.filter((c) => c.severity === "fail").length ?? 0;
      const liveSummary = buildAuditSummary(pages, Date.now() - started);
      completedCritical = liveSummary.criticalFindings;
      completedAdvice = liveSummary.adviceFindings;
      record = await patchRun(
        record,
        {
          progress: {
            current: i + 1,
            total: routes.length,
            currentLabel: route.label,
            criticalFindings: completedCritical,
            adviceFindings: completedAdvice,
          },
        },
        [
          {
            level:
              result.severity === "fail"
                ? "fail"
                : result.severity === "warn"
                  ? "warn"
                  : "ok",
            message: `${pageBadgeLabel(result.severity)} ${route.path} · ${issues.length} ek bulgu · kriter ${passed}/${checked} (${warnC} öneri · ${failC} kritik) · ${result.durationMs}ms`,
          },
        ],
      );
    }

    await throwIfCancelled(runId, signal);

    if (stream) {
      await stream.stop();
      stream = null;
    }

    await context.close();

    const sortedPages = sortPagesByPriority(pages);
    const summary = buildAuditSummary(sortedPages, Date.now() - started);
    const secrets = [config.email, config.password];
    const safePages = sortedPages.map((pageResult) => ({
      ...pageResult,
      finalUrl: redactSecrets(pageResult.finalUrl, secrets),
      findings: pageResult.findings.map((finding) => ({
        ...finding,
        message: redactSecrets(finding.message, secrets),
      })),
      consoleErrors: pageResult.consoleErrors.map((message) =>
        redactSecrets(message, secrets),
      ),
      pageErrors: pageResult.pageErrors.map((message) =>
        redactSecrets(message, secrets),
      ),
      networkFailures: pageResult.networkFailures.map((failure) => ({
        ...failure,
        url: redactSecrets(failure.url, secrets),
        errorText: failure.errorText
          ? redactSecrets(failure.errorText, secrets)
          : undefined,
      })),
    }));

    const report: AuditReport = {
      runId,
      generatedAt: new Date().toISOString(),
      baseUrl,
      emailMasked: maskEmail(config.email),
      viewport: { ...vp },
      summary,
      pages: safePages,
    };

    await writeReport(runId, report);
    await patchRun(
      record,
      {
        status: "completed",
        report,
        progress: {
          current: routes.length,
          total: routes.length,
          currentLabel: "Tamamlandı",
        },
      },
      [
        {
          level: "sys",
          message: `Bitti · ${formatHealthSummaryLine(summary)} · ${Math.round(summary.durationMs / 1000)}s`,
        },
      ],
    );
    void scheduleRunCleanup(runId);
  } catch (err) {
    const cancelled =
      err instanceof RunCancelledError ||
      signal.aborted ||
      (err instanceof Error && err.name === "RunCancelledError");
    if (cancelled) {
      const partialSummary =
        pages.length > 0
          ? buildAuditSummary(sortPagesByPriority(pages), Date.now() - started)
          : undefined;
      if (partialSummary && pages.length > 0) {
        const report: AuditReport = {
          runId,
          generatedAt: new Date().toISOString(),
          baseUrl: config.baseUrl.replace(/\/$/, ""),
          emailMasked: maskEmail(config.email),
          viewport: { ...vp },
          summary: partialSummary,
          pages: sortPagesByPriority(pages),
        };
        await writeReport(runId, report).catch(() => undefined);
        await patchRun(
          record,
          {
            status: "cancelled",
            error: "Kullanıcı tarafından durduruldu",
            report,
            progress: {
              ...record.progress,
              currentLabel: "Durduruldu",
            },
          },
          [
            {
              level: "warn",
              message: `Durduruldu · ${pages.length}/${routes.length} ekran tamamlandı`,
            },
          ],
        );
      } else {
        await patchRun(
          record,
          {
            status: "cancelled",
            error: "Kullanıcı tarafından durduruldu",
            progress: {
              ...record.progress,
              currentLabel: "Durduruldu",
            },
          },
          [{ level: "warn", message: "Koşu yarıda bırakıldı" }],
        );
      }
    } else {
      await patchRun(
        record,
        {
          status: "failed",
          error: redactSecrets(err, [config.email, config.password]),
        },
        [
          {
            level: "fail",
            message: redactSecrets(err, [config.email, config.password]),
          },
        ],
      );
    }
  } finally {
    if (stream) await stream.stop().catch(() => undefined);
    unregisterLivePage(runId);
    await browser?.close().catch(() => undefined);
    endRunControl(runId);
  }
}
