import { promises as fs } from "node:fs";
import path from "node:path";
import type { Page } from "playwright";
import {
  readRequestedViewport,
  resizePageViewport,
} from "./live-viewport";
import { runDir } from "./store";
import type { ViewportMode } from "./types";

const DATA_ROOT = path.join(process.cwd(), "data");

export function globalLivePath(): string {
  return path.join(DATA_ROOT, "live.jpg");
}

export function runLivePath(runId: string): string {
  return path.join(runDir(runId), "live.jpg");
}

/** Windows’ta üzerine yazarken rename sık düşer — güvenli atomik yazım. */
async function writeJpegAtomic(targetPath: string, buf: Buffer): Promise<void> {
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  const tmp = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, buf);
  try {
    await fs.rename(tmp, targetPath);
  } catch {
    try {
      await fs.unlink(targetPath);
    } catch {
      /* yoksa sorun değil */
    }
    try {
      await fs.rename(tmp, targetPath);
    } catch {
      await fs.copyFile(tmp, targetPath);
      await fs.unlink(tmp).catch(() => undefined);
    }
  }
}

/** Atomik yazım: yarım kare okunmasını engeller (kesik önizleme). */
export async function captureLiveFrame(
  page: Page,
  targetPath: string,
): Promise<void> {
  try {
    const buf = await page.screenshot({
      type: "jpeg",
      quality: 62,
      fullPage: false,
      animations: "disabled",
    });
    await writeJpegAtomic(targetPath, buf);
    // Panel keşifte /api/live, koşuda run live kullanır — ikisine de yaz
    const globalPath = globalLivePath();
    if (path.resolve(targetPath) !== path.resolve(globalPath)) {
      await writeJpegAtomic(globalPath, buf).catch(() => undefined);
    }
  } catch {
    /* canlı kare opsiyonel — ana denetimi bozma */
  }
}

export type LiveStreamHandle = {
  stop: () => Promise<void>;
};

export type LiveStreamOptions = {
  /** viewport.mode dosyası için id (runId veya GLOBAL_LIVE_ID) */
  controlId?: string;
  initialMode?: ViewportMode;
  /**
   * true → kayıt sırasında viewport değiştirme (video zoom/glitch önler).
   * Canlı kare yine üretilir.
   */
  lockViewport?: boolean;
};

/** Sayfa gezerken düzenli kare üretir; viewport isteğini de uygular. */
export function startLiveStream(
  page: Page,
  targetPath: string,
  intervalMs = 500,
  options?: LiveStreamOptions,
): LiveStreamHandle {
  let stopped = false;
  let busy = false;
  let appliedMode: ViewportMode = options?.initialMode ?? "desktop";
  const controlId = options?.controlId;
  const lockViewport = options?.lockViewport === true;

  const tick = async () => {
    if (stopped || busy) return;
    busy = true;
    try {
      if (controlId && !lockViewport) {
        const requested = await readRequestedViewport(controlId);
        if (requested && requested !== appliedMode) {
          await resizePageViewport(page, requested);
          appliedMode = requested;
        }
      }
      await captureLiveFrame(page, targetPath);
    } finally {
      busy = false;
    }
  };

  void tick();
  const timer = setInterval(() => void tick(), intervalMs);

  return {
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      await tick();
    },
  };
}

/** Canlı kare her koşuda üretilir; UI’da göstermek ayrı (sonradan açılabilir). */
export function shouldCaptureLive(_config?: { headless?: boolean }): boolean {
  return true;
}
