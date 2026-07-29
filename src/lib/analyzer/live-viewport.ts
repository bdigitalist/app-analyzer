import { promises as fs } from "node:fs";
import path from "node:path";
import type { Page } from "playwright";
import { runDir } from "./store";
import type { ViewportMode } from "./types";

export const GLOBAL_LIVE_ID = "__global__";

export const LIVE_VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
} as const;

export const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

const DATA_ROOT = path.join(process.cwd(), "data");

type LiveEntry = {
  page: Page;
  originalUA: string | null;
  mode: ViewportMode;
};

const livePages = new Map<string, LiveEntry>();

export function viewportRequestPath(id: string): string {
  if (id === GLOBAL_LIVE_ID) {
    return path.join(DATA_ROOT, "live-viewport.mode");
  }
  return path.join(runDir(id), "viewport.mode");
}

/** API → koşu süreci: dosya ile viewport isteği (HMR / worker güvenli) */
export async function requestLiveViewport(
  id: string,
  mode: ViewportMode,
): Promise<void> {
  const file = viewportRequestPath(id);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, mode, "utf8");
}

export async function readRequestedViewport(
  id: string,
): Promise<ViewportMode | null> {
  try {
    const raw = (await fs.readFile(viewportRequestPath(id), "utf8")).trim();
    if (raw === "mobile" || raw === "desktop") return raw;
    return null;
  } catch {
    return null;
  }
}

export function registerLivePage(
  id: string,
  page: Page,
  initialMode: ViewportMode = "desktop",
): void {
  livePages.set(id, {
    page,
    originalUA: null,
    mode: initialMode,
  });
  void requestLiveViewport(id, initialMode).catch(() => undefined);
  void page
    .evaluate(() => navigator.userAgent)
    .then((ua) => {
      const entry = livePages.get(id);
      if (entry && entry.page === page) entry.originalUA = ua;
    })
    .catch(() => undefined);
}

export function unregisterLivePage(id: string): void {
  livePages.delete(id);
  void fs.unlink(viewportRequestPath(id)).catch(() => undefined);
}

/**
 * Playwright sayfasında gerçek viewport boyutu.
 * CDP device-metrics kullanmıyoruz — screenshot ile çakışıyordu.
 */
export async function resizePageViewport(
  page: Page,
  mode: ViewportMode,
  originalUA?: string | null,
): Promise<{ width: number; height: number }> {
  const vp = LIVE_VIEWPORTS[mode];

  // Önceki CDP override varsa temizle (eski denemelerden kalmış olabilir)
  try {
    const session = await page.context().newCDPSession(page);
    await session
      .send("Emulation.clearDeviceMetricsOverride")
      .catch(() => undefined);
    if (mode === "mobile") {
      await session
        .send("Network.setUserAgentOverride", { userAgent: IPHONE_UA })
        .catch(() => undefined);
    } else if (originalUA) {
      await session
        .send("Network.setUserAgentOverride", { userAgent: originalUA })
        .catch(() => undefined);
    }
  } catch {
    /* CDP opsiyonel */
  }

  await page.setViewportSize({ width: vp.width, height: vp.height });
  await page
    .evaluate(() => {
      window.dispatchEvent(new Event("resize"));
    })
    .catch(() => undefined);
  await page.waitForTimeout(450);

  return { width: vp.width, height: vp.height };
}

/**
 * Bellekte sayfa varsa hemen uygula; yoksa sadece dosya isteği yeterli
 * (canlı stream döngüsü uygulayacak).
 */
export async function applyLiveViewport(
  id: string,
  mode: ViewportMode,
): Promise<{
  ok: boolean;
  viewportMode: ViewportMode;
  viewport: { width: number; height: number };
  applied: boolean;
  error?: string;
}> {
  await requestLiveViewport(id, mode);
  const vp = LIVE_VIEWPORTS[mode];
  const entry = livePages.get(id);

  if (!entry || entry.page.isClosed()) {
    return {
      ok: true,
      viewportMode: mode,
      viewport: { width: vp.width, height: vp.height },
      applied: false,
    };
  }

  try {
    await resizePageViewport(entry.page, mode, entry.originalUA);
    entry.mode = mode;
    return {
      ok: true,
      viewportMode: mode,
      viewport: { width: vp.width, height: vp.height },
      applied: true,
    };
  } catch (err) {
    return {
      ok: true,
      viewportMode: mode,
      viewport: { width: vp.width, height: vp.height },
      applied: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
