import { promises as fs } from "node:fs";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { resolveRoutesFromConfig } from "./catalog";
import { loginWithEmailPassword } from "./login";
import {
  runLivePath,
  shouldCaptureLive,
  startLiveStream,
} from "./live-preview";
import {
  registerLivePage,
  unregisterLivePage,
} from "./live-viewport";
import { patchRunWithLog } from "./run-log";
import {
  beginRunControl,
  endRunControl,
  RunCancelledError,
  throwIfCancelled,
} from "./run-control";
import { redactSecrets } from "./request-security";
import { scheduleRunCleanup } from "./cleanup";
import { maskEmail, parseRunId, runDir } from "./store";
import { dismissFirstVisitOverlays, showcasePageTour } from "./first-visit";
import type {
  AuditRunConfig,
  RunRecord,
  VideoReport,
  ViewportMode,
} from "./types";

const DESKTOP = { width: 1440, height: 900 } as const;
const MOBILE = { width: 390, height: 844 } as const;
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

/** Güvenli video dosya adı: sporspec.net-mobile.webm */
export function videoFileName(
  projectSlug: string,
  viewportMode: ViewportMode,
): string {
  const slug = (projectSlug || "site")
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "site";
  return `${slug}-${viewportMode}.webm`;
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

async function patchRun(
  base: RunRecord,
  patch: Partial<RunRecord>,
  lines?: Array<{ level: "info" | "ok" | "warn" | "fail" | "sys"; message: string }>,
): Promise<RunRecord> {
  return patchRunWithLog(base, patch, lines);
}

export async function executeVideoRun(
  runId: string,
  config: AuditRunConfig,
  initial: RunRecord,
): Promise<void> {
  const live = shouldCaptureLive(config);
  const viewportMode: ViewportMode = config.viewportMode ?? "desktop";
  const vp = viewportMode === "mobile" ? MOBILE : DESKTOP;
  let routes = resolveRoutesFromConfig(config.routes);
  if (routes.length === 0) {
    await patchRun(
      initial,
      { status: "failed", error: "Kaydedilecek rota yok. Keşfet veya manuel path ekleyin." },
      [{ level: "fail", message: "Kaydedilecek rota yok" }],
    );
    return;
  }
  if (config.limit && config.limit > 0) {
    routes = routes.slice(0, config.limit);
  }

  const isPublic = config.authMode === "public";

  let record = await patchRun(
    initial,
    {
      status: "running",
      progress: {
        current: 0,
        total: routes.length,
        currentLabel: isPublic ? "Site açılıyor" : "Login",
      },
    },
    [
      { level: "sys", message: `Video oturumu · ${viewportMode} · ${routes.length} ekran` },
      {
        level: "info",
        message: isPublic
          ? "Mod: Açık site · site açılıyor…"
          : "Giriş yapılıyor…",
      },
    ],
  );

  const started = Date.now();
  const videoTmp = path.join(runDir(runId), "_video-tmp");
  await fs.mkdir(videoTmp, { recursive: true });

  let browser: Browser | undefined;
  let stream: ReturnType<typeof startLiveStream> | null = null;
  const liveFile = runLivePath(runId);
  const signal = beginRunControl(runId);
  const screensVisited: VideoReport["screensVisited"] = [];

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
      // Mobil videoda DPR>1 sticky+blur ile zoom/örtme artefaktı üretiyordu
      deviceScaleFactor: 1,
      isMobile: viewportMode === "mobile",
      hasTouch: viewportMode === "mobile",
      userAgent: viewportMode === "mobile" ? IPHONE_UA : undefined,
      recordVideo: {
        dir: videoTmp,
        size: { width: vp.width, height: vp.height },
      },
    });

    const page = await context.newPage();
    registerLivePage(runId, page, viewportMode);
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
    // Video sırasında viewport kilidi + seyrek canlı kare (JPEG thrash yok)
    stream = live
      ? startLiveStream(page, liveFile, 900, {
          controlId: runId,
          initialMode: viewportMode,
          lockViewport: true,
        })
      : null;

    // İlk giriş PWA/çerez/uyarı katmanlarını bir kez kapat — sonraki ekranlarda kalmasın
    const dismissed = await dismissFirstVisitOverlays(page);
    record = await patchRun(
      record,
      {},
      [
        {
          level: "ok",
          message: isPublic
            ? "Site açıldı · gösterim kaydı başladı"
            : "Giriş başarılı · gösterim kaydı başladı",
        },
        {
          level: "info",
          message:
            dismissed > 0
              ? `İlk giriş uyarıları kapatıldı (${dismissed})`
              : "İlk giriş uyarısı görülmedi",
        },
        {
          level: "sys",
          message:
            "Video modu: ürün tanıtımı — kaydırma / ekran gösterimi (denetim yok)",
        },
      ],
    );

    for (let i = 0; i < routes.length; i++) {
      await throwIfCancelled(runId, signal);
      const route = routes[i]!;
      record = await patchRun(
        record,
        {
          progress: {
            current: i + 1,
            total: routes.length,
            currentLabel: `Gösterim · ${route.label}`,
          },
        },
        [
          {
            level: "info",
            message: `GÖSTERİM [${i + 1}/${routes.length}] ${route.label} · ${route.path}`,
          },
        ],
      );
      await page.goto(`${baseUrl}${route.path}`, {
        waitUntil: "domcontentloaded",
        timeout: 60_000,
      });
      await throwIfCancelled(runId, signal);
      // Escape + kısa nefes — asıl settle showcase içinde (layout stabilize)
      await page.keyboard.press("Escape").catch(() => undefined);
      await showcasePageTour(page);
      screensVisited.push({ id: route.id, label: route.label, path: route.path });
      record = await patchRun(record, {}, [
        { level: "ok", message: `Gösterildi ${route.path}` },
      ]);
    }

    await throwIfCancelled(runId, signal);

    if (stream) {
      await stream.stop();
      stream = null;
    }

    await page.close();
    await context.close();

    const files = await fs.readdir(videoTmp);
    const webm = files.find((f) => f.endsWith(".webm"));
    let videoRel: string | null = null;
    if (webm) {
      const { projectSlug } = parseRunId(runId);
      const destName = videoFileName(projectSlug, viewportMode);
      const dest = path.join(runDir(runId), destName);
      // Eski generic ad kalmışsa temizle
      await fs
        .unlink(path.join(runDir(runId), `capture-${viewportMode}.webm`))
        .catch(() => undefined);
      await fs.rename(path.join(videoTmp, webm), dest);
      videoRel = destName;
    }
    await fs.rm(videoTmp, { recursive: true, force: true }).catch(() => undefined);

    const videoReport: VideoReport = {
      runId,
      generatedAt: new Date().toISOString(),
      baseUrl,
      emailMasked: maskEmail(config.email),
      viewportMode,
      viewport: { ...vp },
      durationMs: Date.now() - started,
      routeCount: screensVisited.length,
      videoRel,
      screensVisited,
    };

    await fs.writeFile(
      path.join(runDir(runId), "video-report.json"),
      JSON.stringify(videoReport, null, 2),
      "utf8",
    );

    await patchRun(
      record,
      {
        status: "completed",
        videoReport,
        progress: {
          current: routes.length,
          total: routes.length,
          currentLabel: "Video hazır",
        },
      },
      [
        {
          level: "sys",
          message: `Video hazır · ${screensVisited.length} ekran · ${Math.round(videoReport.durationMs / 1000)}s`,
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
        [
          {
            level: "warn",
            message: `Video durduruldu · ${screensVisited.length}/${routes.length} ekran`,
          },
        ],
      );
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
